use crate::commands::{
    ModelDetail, ModelFile, ModelItem, PaginatedModels, CollectionRef,
    FolderImportResult, SkippedEntry,
};
use crate::db::schema::DEFAULT_USER_ID;
use crate::errors::AppError;
use crate::services::archive::{extract_7z, extract_zip};
use crate::services::path_util::{is_safe_id, resolve_upload_relative_path, MAX_ASSET_BYTES};
use crate::services::storage::{ExtractedFile, get_unique_filename, is_3d_file, is_stl_file, primary_3d_index};
use base64::{engine::general_purpose, Engine as _};
use rusqlite::OptionalExtension;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use uuid::Uuid;
use crate::db::get_db_connection;

#[tauri::command]
pub async fn get_models(
    app: AppHandle,
    page: u32,
    limit: u32,
    search: Option<String>,
    tag: Option<String>,
    collection_id: Option<String>,
    filter: Option<String>,
) -> Result<PaginatedModels, AppError> {
    let page = page.max(1);
    let limit = limit.max(1).min(100);
    let offset = (page - 1) * limit;

    let conn = get_db_connection(&app).map_err(|e| AppError::from(e.to_string()))?;

    // Build WHERE clause and owned params
    let mut where_clauses: Vec<String> = vec![];
    let mut params_list: Vec<String> = Vec::new();

    if let Some(ref s) = search {
        // Escape LIKE metacharacters so searching for "100%" or "a_b" matches
        // literally instead of acting as a wildcard.
        let escaped = s.replace('\\', "\\").replace('%', "\\%").replace('_', "\\_");
        where_clauses.push("(m.title LIKE ? ESCAPE '\\' OR m.description LIKE ? ESCAPE '\\')".to_string());
        let sp = format!("%{}%", escaped);
        params_list.push(sp.clone());
        params_list.push(sp);
    }

    // tag may be a comma-separated list; a model matches when it has ANY of
    // the requested tags (OR semantics).
    if let Some(ref t) = tag {
        let names: Vec<String> = t.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()).map(|s| s.to_string()).collect();
        if !names.is_empty() {
            let placeholders = vec!["?"; names.len()].join(", ");
            where_clauses.push(format!(
                "EXISTS (SELECT 1 FROM model_tags mt JOIN tags tg ON tg.id = mt.tag_id WHERE mt.model_id = m.id AND tg.name IN ({placeholders}))"
            ));
            params_list.extend(names);
        }
    }

    if let Some(ref c) = collection_id {
        where_clauses.push("EXISTS (SELECT 1 FROM collection_models cm WHERE cm.collection_id = ? AND cm.model_id = m.id)".to_string());
        params_list.push(c.clone());
    }

    if let Some(ref f) = filter {
        if f == "favorites" {
            where_clauses.push("EXISTS (SELECT 1 FROM favorites fav WHERE fav.user_id = ? AND fav.model_id = m.id)".to_string());
            params_list.push(DEFAULT_USER_ID.to_string());
        }
    }

    let where_sql = if where_clauses.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", where_clauses.join(" AND "))
    };

    // Count total
    let count_sql = format!("SELECT COUNT(*) FROM models m {}", where_sql);
    let mut stmt = conn.prepare(&count_sql).map_err(|e| AppError::from(e.to_string()))?;
    let total: u32 = stmt.query_row(rusqlite::params_from_iter(params_list.iter()), |row| row.get(0))
        .map_err(|e| AppError::from(e.to_string()))?;

    // Fetch models
    let select_sql = format!(
        r#"
        SELECT m.id, m.user_id, m.title, m.description, m.thumbnail_path, m.thumbnail_status,
               m.created_at, m.updated_at, u.username as owner_username,
               COUNT(DISTINCT f.id) as files_count,
               GROUP_CONCAT(DISTINCT tg.name) as tags,
               MAX(CASE WHEN f.is_primary_3d = 1 THEN f.id END) as primary_file_id,
               MAX(CASE WHEN f.is_primary_3d = 1 THEN f.filename END) as primary_filename,
               MAX(CASE WHEN f.is_primary_3d = 1 THEN f.original_name END) as primary_original_name,
               MAX(CASE WHEN f.is_primary_3d = 1 THEN f.mime_type END) as primary_mime_type,
               MAX(CASE WHEN f.is_primary_3d = 1 THEN f.file_size END) as primary_file_size,
               MAX(CASE WHEN f.is_primary_3d = 1 THEN f.file_path END) as primary_file_path,
               EXISTS(SELECT 1 FROM favorites fav WHERE fav.user_id = ? AND fav.model_id = m.id) as is_favorited
        FROM models m
        LEFT JOIN users u ON u.id = m.user_id
        LEFT JOIN files f ON f.model_id = m.id
        LEFT JOIN model_tags mt ON mt.model_id = m.id
        LEFT JOIN tags tg ON tg.id = mt.tag_id
        {}
        GROUP BY m.id
        ORDER BY m.created_at DESC
        LIMIT ? OFFSET ?
        "#,
        where_sql
    );

    // Order matters: the favorites `?` sits in the SELECT list, before the WHERE clause.
    let mut all_params = vec![DEFAULT_USER_ID.to_string()];
    all_params.extend(params_list);
    all_params.push(limit.to_string());
    all_params.push(offset.to_string());

    let mut stmt = conn.prepare(&select_sql).map_err(|e| AppError::from(e.to_string()))?;
    let rows = stmt.query_map(rusqlite::params_from_iter(all_params.iter()), |row| {
        let tags_str: Option<String> = row.get(10)?;
        // GROUP_CONCAT order is unspecified; sort so the tag list is stable.
        let tags = tags_str.map(|s| {
            let mut v: Vec<String> = s.split(',').map(|t| t.to_string()).collect();
            v.sort();
            v
        }).unwrap_or_default();

        let primary_file = if let Some(id) = row.get::<_, Option<String>>(11)? {
            Some(ModelFile {
                id,
                filename: row.get(12)?,
                original_name: row.get(13)?,
                mime_type: row.get(14)?,
                file_size: row.get(15)?,
                file_path: row.get(16)?,
                is_primary_3d: 1,
            })
        } else {
            None
        };

        Ok(ModelItem {
            id: row.get(0)?,
            user_id: row.get(1)?,
            title: row.get(2)?,
            description: row.get(3)?,
            thumbnail_path: row.get(4)?,
            thumbnail_status: row.get(5)?,
            created_at: row.get(6)?,
            updated_at: row.get(7)?,
            owner_username: row.get(8)?,
            files_count: row.get(9)?,
            tags,
            primary_file,
            is_favorited: row.get(17)?,
        })
    }).map_err(|e| AppError::from(e.to_string()))?;

    let models = rows.map(|r| r.map_err(|e| AppError::from(e.to_string()))).collect::<Result<_, _>>()?;

    Ok(PaginatedModels { models, total, page, limit })
}

#[tauri::command]
pub async fn get_model_detail(
    app: AppHandle,
    id: String,
) -> Result<ModelDetail, AppError> {
    let conn = get_db_connection(&app).map_err(|e| AppError::from(e.to_string()))?;
    let user_id = DEFAULT_USER_ID.to_string();

    let model = conn.query_row(
        r#"SELECT m.id, m.user_id, m.title, m.description, m.thumbnail_path, m.thumbnail_status,
               m.created_at, m.updated_at, u.username as owner_username,
               EXISTS(SELECT 1 FROM favorites fav WHERE fav.user_id = ? AND fav.model_id = m.id) as is_favorited
        FROM models m
        LEFT JOIN users u ON u.id = m.user_id
        WHERE m.id = ?"#,
        rusqlite::params![&user_id, &id],
        |row| {
            Ok((
                row.get::<_, String>(0)?,   // m.id
                row.get::<_, String>(1)?,   // m.user_id
                row.get::<_, String>(2)?,   // m.title
                row.get::<_, String>(3)?,   // m.description
                row.get::<_, Option<String>>(4)?,  // m.thumbnail_path
                row.get::<_, String>(5)?,   // m.thumbnail_status
                row.get::<_, String>(6)?,   // m.created_at
                row.get::<_, String>(7)?,   // m.updated_at
                row.get::<_, String>(8)?,   // u.username as owner_username
                row.get::<_, bool>(9)?,     // is_favorited
            ))
        },
    ).map_err(|e| AppError::from(e.to_string()))?;

    // Tags
    let tags: Vec<String> = conn.prepare("SELECT tg.name FROM tags tg JOIN model_tags mt ON mt.tag_id = tg.id WHERE mt.model_id = ?")
        .map_err(|e| AppError::from(e.to_string()))?
        .query_map(rusqlite::params![&id], |row| row.get(0))
        .map_err(|e| AppError::from(e.to_string()))?
        .filter_map(Result::ok)
        .collect();

    // Files
    let files: Vec<ModelFile> = conn.prepare("SELECT id, filename, original_name, mime_type, file_size, file_path, is_primary_3d FROM files WHERE model_id = ?")
        .map_err(|e| AppError::from(e.to_string()))?
        .query_map(rusqlite::params![&id], |row| {
            Ok(ModelFile {
                id: row.get(0)?,
                filename: row.get(1)?,
                original_name: row.get(2)?,
                mime_type: row.get(3)?,
                file_size: row.get(4)?,
                file_path: row.get(5)?,
                is_primary_3d: row.get::<_, i32>(6)?,
            })
        })
        .map_err(|e| AppError::from(e.to_string()))?
        .filter_map(Result::ok)
        .collect();

    // Collections
    let collections: Vec<CollectionRef> = conn.prepare("SELECT c.id, c.name FROM collections c JOIN collection_models cm ON cm.collection_id = c.id WHERE cm.model_id = ?")
        .map_err(|e| AppError::from(e.to_string()))?
        .query_map(rusqlite::params![&id], |row| {
            Ok(CollectionRef { id: row.get(0)?, name: row.get(1)? })
        })
        .map_err(|e| AppError::from(e.to_string()))?
        .filter_map(Result::ok)
        .collect();

    Ok(ModelDetail {
        id: model.0,
        user_id: model.1,
        title: model.2,
        description: model.3,
        thumbnail_path: model.4,
        thumbnail_status: model.5,
        created_at: model.6,
        updated_at: model.7,
        owner_username: model.8,
        is_favorited: model.9,
        tags,
        files,
        collections,
    })
}

/// Shared import path: copy/extract the given files into a fresh model
/// directory and commit all rows in one transaction. Used by both
/// `import_models` and `import_folder`.
async fn import_model_from_files(
    app: AppHandle,
    file_paths: Vec<String>,
    title: Option<String>,
    description: Option<String>,
    tags: Option<String>,
    collection_id: Option<String>,
) -> Result<ModelDetail, AppError> {
    let model_id = Uuid::new_v4().to_string();
    let now = chrono::Utc::now().to_rfc3339();
    let user_id = DEFAULT_USER_ID.to_string();

    // Use the same app_data_dir as the DB and asset protocol. SLAG3D_APP_DATA_DIR
    // is already set once at startup in lib.rs, so no need to set it again here.
    let app_data_dir = app.path().app_data_dir().map_err(|e| AppError::from(e.to_string()))?;
    let models_dir = app_data_dir.join("uploads").join("models").join(&model_id);
    fs::create_dir_all(&models_dir).map_err(|e| AppError::from(e.to_string()))?;

    // Any failure before the DB commit must not leave a model directory with
    // no metadata row pointing at it. Extract first, then commit all rows in
    // one transaction; on either failure remove the directory we created.
    let extracted_result: Result<Vec<ExtractedFile>, AppError> = (|| {
        let mut all_extracted_files = Vec::new();
        for file_path_str in &file_paths {
            let path = Path::new(file_path_str);
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();

            let extracted = match ext.as_str() {
                "zip" => {
                    extract_zip(path, &model_id)
                        .map_err(|e| format!("Failed to extract {}: {}", file_path_str, e))?
                },
                "7z" => {
                    extract_7z(path, &model_id)
                        .map_err(|e| format!("Failed to extract {}: {}", file_path_str, e))?
                },
                _ => {
                    // Single file - copy to model dir
                    let raw_filename = match path.file_name() {
                        Some(name) => name.to_string_lossy().to_string(),
                        None => continue,
                    };
                    let (filename, dest_path) = get_unique_filename(&models_dir, &raw_filename);
                    fs::copy(path, &dest_path).map_err(|e| AppError::from(e.to_string()))?;
                    let size = fs::metadata(&dest_path).map_err(|e| AppError::from(e.to_string()))?.len();
                    vec![ExtractedFile {
                        filename,
                        destination_path: dest_path,
                        size,
                    }]
                }
            };

            all_extracted_files.extend(extracted);
        }

        if !all_extracted_files.iter().any(|f| is_3d_file(&f.filename)) {
            return Err(AppError::from("No 3D files found. PDFs can only be attached to a model with a 3D file.".to_string()));
        }
        Ok(all_extracted_files)
    })();

    let all_extracted_files = match extracted_result {
        Ok(files) => files,
        Err(e) => {
            let _ = fs::remove_dir_all(&models_dir);
            return Err(e);
        }
    };

    // Insert model
    let model_title = title.unwrap_or_else(|| "Untitled Model".to_string());
    let model_description = description.unwrap_or_default();

    let db_result: Result<(), AppError> = (|| {
        let mut conn = get_db_connection(&app).map_err(|e| AppError::from(e.to_string()))?;
        let tx = conn.transaction().map_err(|e| AppError::from(e.to_string()))?;

        tx.execute(
            "INSERT INTO models (id, user_id, title, description, thumbnail_status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)",
            rusqlite::params![&model_id, &user_id, &model_title, &model_description, &now, &now],
        ).map_err(|e| AppError::from(e.to_string()))?;

        // Insert files with public paths so the asset protocol can serve them.
        // Prefer an STL as the primary file when one is present.
        let primary_idx = primary_3d_index(&all_extracted_files);
        for (idx, file) in all_extracted_files.iter().enumerate() {
            let file_id = Uuid::new_v4().to_string();
            let mime_type = mime_guess::from_path(&file.destination_path).first_or_octet_stream().to_string();
            let is_primary = if Some(idx) == primary_idx { 1 } else { 0 };
            let public_path = format!("/uploads/models/{}/{}", model_id, file.filename);

            tx.execute(
                "INSERT INTO files (id, model_id, filename, original_name, mime_type, file_size, file_path, is_primary_3d) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                rusqlite::params![
                    &file_id, &model_id, &file.filename, &file.filename,
                    &mime_type, file.size as i64, &public_path, is_primary
                ],
            ).map_err(|e| AppError::from(e.to_string()))?;
        }

        // Handle tags
        if let Some(tag_string) = tags {
            for tag_name in tag_string.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()) {
                let new_tag_id = Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT OR IGNORE INTO tags (id, name) VALUES (?, ?)",
                    rusqlite::params![&new_tag_id, tag_name],
                ).map_err(|e| AppError::from(e.to_string()))?;

                let tag_id: String = tx.query_row(
                    "SELECT id FROM tags WHERE name = ?",
                    rusqlite::params![tag_name],
                    |row| row.get(0),
                ).map_err(|e| AppError::from(e.to_string()))?;

                tx.execute(
                    "INSERT OR IGNORE INTO model_tags (model_id, tag_id) VALUES (?, ?)",
                    rusqlite::params![&model_id, &tag_id],
                ).map_err(|e| AppError::from(e.to_string()))?;
            }
        }

        // Add to collection if provided
        if let Some(cid) = collection_id {
            tx.execute(
                "INSERT OR IGNORE INTO collection_models (collection_id, model_id) VALUES (?, ?)",
                rusqlite::params![&cid, &model_id],
            ).map_err(|e| AppError::from(e.to_string()))?;
        }

        tx.commit().map_err(|e| AppError::from(e.to_string()))
    })();

    if let Err(e) = db_result {
        let _ = fs::remove_dir_all(&models_dir);
        return Err(e);
    }

    get_model_detail(app, model_id).await
}

#[tauri::command]
pub async fn import_models(
    app: AppHandle,
    file_paths: Vec<String>,
    title: Option<String>,
    description: Option<String>,
    tags: Option<String>,
    collection_id: Option<String>,
) -> Result<ModelDetail, AppError> {
    import_model_from_files(app, file_paths, title, description, tags, collection_id).await
}

fn is_importable_ext(ext: &str) -> bool {
    matches!(ext, "stl" | "3mf" | "obj" | "pdf" | "zip" | "7z")
}

/// Recursively collect every importable file under `dir` (3D, PDF, zip/7z).
/// Unrecognized files are recorded in `skipped` and ignored.
fn collect_folder_files(dir: &Path, skipped: &mut Vec<SkippedEntry>) -> Result<Vec<String>, AppError> {
    let mut files = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| AppError::from(e.to_string()))? {
        let entry = entry.map_err(|e| AppError::from(e.to_string()))?;
        let path = entry.path();
        if path.is_dir() {
            files.extend(collect_folder_files(&path, skipped)?);
        } else if path.is_file() {
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
            if is_importable_ext(&ext) {
                files.push(path.to_string_lossy().to_string());
            } else {
                let name = path.file_name().map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| path.to_string_lossy().to_string());
                skipped.push(SkippedEntry { name, reason: format!("Unsupported file type (.{})", ext) });
            }
        }
    }
    Ok(files)
}

/// Import an entire folder: each root-level file becomes its own model, and
/// each subfolder becomes one combined multi-file model (nested subfolders are
/// flattened into it). Tags/collection are applied to every imported model.
#[tauri::command]
pub async fn import_folder(
    app: AppHandle,
    folder_path: String,
    tags: Option<String>,
    collection_id: Option<String>,
) -> Result<FolderImportResult, AppError> {
    let root = Path::new(&folder_path);
    if !root.is_dir() {
        return Err(AppError::from(format!("Not a directory: {}", folder_path)));
    }

    let mut imported: u32 = 0;
    let mut skipped: Vec<SkippedEntry> = Vec::new();

    let mut root_files: Vec<PathBuf> = Vec::new();
    let mut subfolders: Vec<PathBuf> = Vec::new();
    for entry in fs::read_dir(root).map_err(|e| AppError::from(e.to_string()))? {
        let entry = entry.map_err(|e| AppError::from(e.to_string()))?;
        let path = entry.path();
        if path.is_dir() {
            subfolders.push(path);
        } else if path.is_file() {
            root_files.push(path);
        }
    }

    // Each root-level file becomes its own model, titled by its filename.
    for path in &root_files {
        let name = path.file_name().map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| path.to_string_lossy().to_string());
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        if !is_importable_ext(&ext) {
            skipped.push(SkippedEntry { name, reason: format!("Unsupported file type (.{})", ext) });
            continue;
        }
        let title = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Untitled Model").to_string();
        match import_model_from_files(
            app.clone(),
            vec![path.to_string_lossy().to_string()],
            Some(title),
            None,
            tags.clone(),
            collection_id.clone(),
        ).await {
            Ok(_) => imported += 1,
            Err(e) => skipped.push(SkippedEntry { name, reason: e.to_string() }),
        }
    }

    // Each subfolder becomes one combined multi-file model.
    for folder in &subfolders {
        let name = folder.file_name().map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| folder.to_string_lossy().to_string());
        let files = match collect_folder_files(folder, &mut skipped) {
            Ok(files) => files,
            Err(e) => { skipped.push(SkippedEntry { name, reason: e.to_string() }); continue; }
        };
        if files.is_empty() {
            skipped.push(SkippedEntry { name, reason: "No importable files found".to_string() });
            continue;
        }
        match import_model_from_files(
            app.clone(),
            files,
            Some(name.clone()),
            None,
            tags.clone(),
            collection_id.clone(),
        ).await {
            Ok(_) => imported += 1,
            Err(e) => skipped.push(SkippedEntry { name, reason: e.to_string() }),
        }
    }

    Ok(FolderImportResult { imported, skipped })
}

#[tauri::command]
pub async fn update_model(
    app: AppHandle,
    id: String,
    title: Option<String>,
    description: Option<String>,
    tags: Option<String>,
    primary_file_id: Option<String>,
) -> Result<(), AppError> {
    let mut conn = get_db_connection(&app).map_err(|e| AppError::from(e.to_string()))?;
    let now = chrono::Utc::now().to_rfc3339();

    // Title, tags and primary file must succeed or fail together. Previously a
    // tag failure left the title changed and the model with no tags at all.
    let tx = conn.transaction().map_err(|e| AppError::from(e.to_string()))?;

    // Fail loudly on a nonexistent id instead of silently succeeding.
    let exists: Option<String> = tx.query_row(
        "SELECT id FROM models WHERE id = ?1",
        rusqlite::params![&id],
        |row| row.get(0),
    ).optional().map_err(|e| AppError::from(e.to_string()))?;
    if exists.is_none() {
        return Err(AppError::from("Model not found".to_string()));
    }

    if let Some(t) = title {
        tx.execute("UPDATE models SET title = ?, updated_at = ? WHERE id = ?", rusqlite::params![&t, &now, &id]).map_err(|e| AppError::from(e.to_string()))?;
    }
    if let Some(d) = description {
        tx.execute("UPDATE models SET description = ?, updated_at = ? WHERE id = ?", rusqlite::params![&d, &now, &id]).map_err(|e| AppError::from(e.to_string()))?;
    }

    if let Some(tag_string) = tags {
        tx.execute("DELETE FROM model_tags WHERE model_id = ?", rusqlite::params![&id]).map_err(|e| AppError::from(e.to_string()))?;
        for tag_name in tag_string.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()) {
            let new_tag_id = Uuid::new_v4().to_string();
            tx.execute("INSERT OR IGNORE INTO tags (id, name) VALUES (?, ?)", rusqlite::params![&new_tag_id, tag_name]).map_err(|e| AppError::from(e.to_string()))?;
            let tag_id: String = tx.query_row("SELECT id FROM tags WHERE name = ?", rusqlite::params![tag_name], |row| row.get(0)).map_err(|e| AppError::from(e.to_string()))?;
            tx.execute("INSERT OR IGNORE INTO model_tags (model_id, tag_id) VALUES (?, ?)", rusqlite::params![&id, &tag_id]).map_err(|e| AppError::from(e.to_string()))?;
        }
    }

    if let Some(pfid) = primary_file_id {
        let filename: Option<String> = tx
            .prepare("SELECT filename FROM files WHERE id = ? AND model_id = ?")
            .map_err(|e| AppError::from(e.to_string()))?
            .query_row(rusqlite::params![&pfid, &id], |row| row.get(0))
            .optional()
            .map_err(|e| AppError::from(e.to_string()))?;
        if !filename.as_deref().is_some_and(is_3d_file) {
            return Err(AppError::from("Only 3D files can be set as primary".to_string()));
        }
        tx.execute("UPDATE files SET is_primary_3d = 0 WHERE model_id = ?", rusqlite::params![&id]).map_err(|e| AppError::from(e.to_string()))?;
        tx.execute("UPDATE files SET is_primary_3d = 1 WHERE id = ? AND model_id = ?", rusqlite::params![&pfid, &id]).map_err(|e| AppError::from(e.to_string()))?;
    }

    tx.commit().map_err(|e| AppError::from(e.to_string()))
}

/// Add supplementary files to an existing model. Mirrors the web server's
/// `POST /api/models/{id}/files` flow: extract archives, copy direct files,
/// designate the largest 3D file as primary when it beats the current one.
#[tauri::command]
pub async fn add_model_files(
    app: AppHandle,
    model_id: String,
    file_paths: Vec<String>,
) -> Result<Vec<ModelFile>, AppError> {
    if !is_safe_id(&model_id) {
        return Err(AppError::from("Invalid model ID".to_string()));
    }
    let app_data_dir = app.path().app_data_dir().map_err(|e| AppError::from(e.to_string()))?;
    let models_dir = app_data_dir.join("uploads").join("models").join(&model_id);
    fs::create_dir_all(&models_dir).map_err(|e| AppError::from(e.to_string()))?;

    // Remember which files already belong to the model so a failed import
    // can remove only the files it added, never the existing ones.
    let existing: HashSet<_> = fs::read_dir(&models_dir)
        .map_err(|e| AppError::from(e.to_string()))?
        .filter_map(|e| e.ok().map(|e| e.file_name()))
        .collect();
    let cleanup_new_files = || {
        if let Ok(entries) = fs::read_dir(&models_dir) {
            for entry in entries.flatten() {
                if !existing.contains(&entry.file_name()) && entry.path().is_file() {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    };

    let extracted_result: Result<Vec<ExtractedFile>, AppError> = (|| {
        let mut all_extracted: Vec<ExtractedFile> = Vec::new();
        for file_path_str in &file_paths {
            let path = Path::new(file_path_str);
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
            let extracted = match ext.as_str() {
                "zip" => extract_zip(path, &model_id)
                    .map_err(|e| format!("Failed to extract {}: {}", file_path_str, e))?,
                "7z" => extract_7z(path, &model_id)
                    .map_err(|e| format!("Failed to extract {}: {}", file_path_str, e))?,
                _ => {
                    let raw_filename = match path.file_name() {
                        Some(name) => name.to_string_lossy().to_string(),
                        None => continue,
                    };
                    let (filename, dest_path) = get_unique_filename(&models_dir, &raw_filename);
                    fs::copy(path, &dest_path).map_err(|e| AppError::from(e.to_string()))?;
                    let size = fs::metadata(&dest_path).map_err(|e| AppError::from(e.to_string()))?.len();
                    vec![ExtractedFile {
                        filename,
                        destination_path: dest_path,
                        size,
                    }]
                }
            };
            all_extracted.extend(extracted);
        }
        if all_extracted.is_empty() {
            return Err(AppError::from("No valid 3D files found in archives".to_string()));
        }
        Ok(all_extracted)
    })();

    let all_extracted = match extracted_result {
        Ok(files) => files,
        Err(e) => {
            cleanup_new_files();
            return Err(e);
        }
    };

    let db_result: Result<Vec<ModelFile>, AppError> = (|| {
        let mut conn = get_db_connection(&app).map_err(|e| AppError::from(e.to_string()))?;
        let tx = conn.transaction().map_err(|e| AppError::from(e.to_string()))?;

        let mut inserted: Vec<ModelFile> = Vec::new();
        for file in &all_extracted {
            let file_id = Uuid::new_v4().to_string();
            let mime_type = mime_guess::from_path(&file.destination_path).first_or_octet_stream().to_string();
            let public_path = format!("/uploads/models/{}/{}", model_id, file.filename);
            tx.execute(
                "INSERT INTO files (id, model_id, filename, original_name, mime_type, file_size, file_path, is_primary_3d) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                rusqlite::params![
                    &file_id, &model_id, &file.filename, &file.filename,
                    &mime_type, file.size as i64, &public_path, 0,
                ],
            ).map_err(|e| AppError::from(e.to_string()))?;
            inserted.push(ModelFile {
                id: file_id,
                filename: file.filename.clone(),
                original_name: file.filename.clone(),
                mime_type,
                file_size: file.size,
                file_path: public_path,
                is_primary_3d: 0,
            });
        }

        // Recompute primary: an STL always wins. A new STL displaces a
        // non-STL primary; a non-STL never displaces an STL primary; within
        // the same class the larger file wins.
        let current_primary = tx
            .prepare("SELECT id, filename, file_size FROM files WHERE model_id = ? AND is_primary_3d = 1")
            .map_err(|e| AppError::from(e.to_string()))?
            .query_row(
                rusqlite::params![&model_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, i64>(2)?)),
            )
            .optional()
            .map_err(|e| AppError::from(e.to_string()))?;

        let best_new = inserted
            .iter()
            .filter(|f| is_3d_file(&f.original_name))
            .max_by_key(|f| (is_stl_file(&f.original_name), f.file_size));

        if let Some(best) = best_new {
            let best_is_stl = is_stl_file(&best.original_name);
            let current_is_stl = current_primary.as_ref().map_or(false, |(_, name, _)| is_stl_file(name));
            let current_size = current_primary.map_or(0, |(_, _, size)| size);

            let promote = if best_is_stl != current_is_stl {
                best_is_stl
            } else {
                best.file_size as u64 > current_size as u64
            };

            if promote {
                tx.execute("UPDATE files SET is_primary_3d = 0 WHERE model_id = ?", rusqlite::params![&model_id])
                    .map_err(|e| AppError::from(e.to_string()))?;
                tx.execute("UPDATE files SET is_primary_3d = 1 WHERE id = ? AND model_id = ?", rusqlite::params![&best.id, &model_id])
                    .map_err(|e| AppError::from(e.to_string()))?;
            }
        }

        tx.commit().map_err(|e| AppError::from(e.to_string()))?;
        Ok(inserted)
    })();

    match db_result {
        Ok(inserted) => Ok(inserted),
        Err(e) => {
            cleanup_new_files();
            Err(e)
        }
    }
}

#[tauri::command]
pub async fn delete_model(app: AppHandle, id: String) -> Result<(), AppError> {
    if !is_safe_id(&id) {
        return Err(AppError::from("Invalid model ID".to_string()));
    }
    // Hard delete — matches the Express server's `DELETE /api/models/:id`
    // (purge files from disk, then cascade the DB row). The spec for the
    // Tauri build also specifies "Removes DB records and deletes files from
    // disk" (design doc §5.2), so soft-delete was an implementation
    // inconsistency with the server. Aligning on hard delete means the same
    // model can never be recovered from either surface.
    let mut conn = get_db_connection(&app).map_err(|e| AppError::from(e.to_string()))?;

    let app_data_dir = app.path().app_data_dir().map_err(|e| AppError::from(e.to_string()))?;
    let models_dir = app_data_dir.join("uploads").join("models").join(&id);
    let thumb_path = app_data_dir.join("uploads").join("thumbnails").join(format!("{}.png", id));

    // Stage the files on disk before touching the DB. Renames within app data
    // are atomic and reversible, so a failed DB transaction can put everything
    // back. Deleting files first would leave DB rows pointing at missing files.
    let staging = app_data_dir.join(format!(".delete-staging-{}", Uuid::new_v4()));
    fs::create_dir_all(&staging).map_err(|e| AppError::from(e.to_string()))?;
    let mut staged_model: Option<PathBuf> = None;
    let mut staged_thumb: Option<PathBuf> = None;

    if models_dir.exists() {
        let dest = staging.join("model");
        if let Err(e) = fs::rename(&models_dir, &dest) {
            let _ = fs::remove_dir_all(&staging);
            return Err(AppError::from(e.to_string()));
        }
        staged_model = Some(dest);
    }

    if thumb_path.exists() {
        let dest = staging.join("thumbnail.png");
        if let Err(e) = fs::rename(&thumb_path, &dest) {
            if let Some(ref model) = staged_model {
                let _ = fs::rename(model, &models_dir);
            }
            let _ = fs::remove_dir_all(&staging);
            return Err(AppError::from(e.to_string()));
        }
        staged_thumb = Some(dest);
    }

    // Delete database record. Migration v7 added `FOREIGN KEY ... ON DELETE
    // CASCADE` from files/model_tags/favorites/collection_models to models, so
    // deleting the model row cascades to the dependents within this transaction.
    let delete_result = (|| -> Result<(), AppError> {
        let tx = conn.transaction().map_err(|e| AppError::from(e.to_string()))?;
        tx.execute("DELETE FROM models WHERE id = ?", rusqlite::params![&id])
            .map_err(|e| AppError::from(e.to_string()))?;
        tx.commit().map_err(|e| AppError::from(e.to_string()))
    })();

    if let Err(e) = delete_result {
        // DB unchanged — put the staged files back so the vault stays whole.
        if let Some(ref model) = staged_model {
            let _ = fs::rename(model, &models_dir);
        }
        if let Some(ref thumb) = staged_thumb {
            let _ = fs::rename(thumb, &thumb_path);
        }
        let _ = fs::remove_dir_all(&staging);
        return Err(e);
    }

    // DB committed; the staged files are now unreferenced and safe to drop.
    let _ = fs::remove_dir_all(&staging);
    Ok(())
}

#[tauri::command]
pub async fn delete_model_file(app: AppHandle, model_id: String, file_id: String) -> Result<(), AppError> {
    let mut conn = get_db_connection(&app).map_err(|e| AppError::from(e.to_string()))?;

    // Get the file to delete
    let file = conn.query_row(
        "SELECT file_path, is_primary_3d, original_name FROM files WHERE id = ? AND model_id = ?",
        rusqlite::params![&file_id, &model_id],
        |row| {
            Ok((
                row.get::<_, String>(0)?,  // file_path
                row.get::<_, i32>(1)?,     // is_primary_3d
                row.get::<_, String>(2)?,  // original_name
            ))
        },
    ).map_err(|e| AppError::from(e.to_string()))?;

    // Resolve the physical path through the shared containment check.
    let app_data_dir = app.path().app_data_dir().map_err(|e| AppError::from(e.to_string()))?;
    let uploads_dir = app_data_dir.join("uploads");
    let full_path = resolve_upload_relative_path(&file.0, &uploads_dir)?;

    // All DB mutations in one transaction: delete the row, and if it was the
    // primary 3D file, promote a replacement. A failure at any step rolls the
    // whole thing back, so the DB never disagrees with the disk.
    let tx_result = (|| -> Result<(), AppError> {
        let tx = conn.transaction().map_err(|e| AppError::from(e.to_string()))?;
        tx.execute("DELETE FROM files WHERE id = ?", rusqlite::params![&file_id])
            .map_err(|e| AppError::from(e.to_string()))?;

        if file.1 == 1 {
            // Same rule as add_model_files: prefer an STL when one remains,
            // otherwise the first 3D file. The old LIKE query picked by size
            // and could displace a small STL with a large OBJ.
            let remaining = tx.query_row(
                "SELECT id FROM files WHERE model_id = ? AND is_primary_3d = 0 AND (lower(original_name) LIKE '%.stl' OR lower(original_name) LIKE '%.3mf' OR lower(original_name) LIKE '%.obj') ORDER BY CASE WHEN lower(original_name) LIKE '%.stl' THEN 0 ELSE 1 END, created_at LIMIT 1",
                rusqlite::params![&model_id],
                |row| row.get::<_, String>(0),
            ).optional().map_err(|e| AppError::from(e.to_string()))?;

            match remaining {
                Some(rem_id) => {
                    tx.execute("UPDATE files SET is_primary_3d = 1 WHERE id = ?", rusqlite::params![&rem_id])
                        .map_err(|e| AppError::from(e.to_string()))?;
                }
                None => {
                    // No remaining 3D files — mark the model's thumbnail failed.
                    let now = chrono::Utc::now().to_rfc3339();
                    tx.execute("UPDATE models SET thumbnail_status = 'failed', updated_at = ? WHERE id = ?", rusqlite::params![&now, &model_id])
                        .map_err(|e| AppError::from(e.to_string()))?;
                }
            }
        }

        tx.commit().map_err(|e| AppError::from(e.to_string()))
    })();

    if tx_result.is_err() {
        return tx_result;
    }

    // DB committed; now safe to remove the physical file. If this fails the
    // DB row is already gone — a stale file on disk is harmless (nothing
    // references it), whereas the reverse would leave a row pointing at a
    // missing file.
    if full_path.is_file() {
        // The DB row is already committed as deleted; a stale file on disk is
        // harmless (nothing references it), so a failed delete here must not
        // turn a successful operation into an error.
        let _ = fs::remove_file(&full_path);
    }

    Ok(())
}

#[tauri::command]
pub async fn toggle_favorite(app: AppHandle, id: String) -> Result<bool, AppError> {
    let conn = get_db_connection(&app).map_err(|e| AppError::from(e.to_string()))?;
    let user_id = DEFAULT_USER_ID.to_string();

    let exists: bool = conn.query_row(
        "SELECT 1 FROM favorites WHERE user_id = ? AND model_id = ?",
        rusqlite::params![&user_id, &id],
        |_| Ok(true),
    ).unwrap_or(false);

    if exists {
        conn.execute("DELETE FROM favorites WHERE user_id = ? AND model_id = ?", rusqlite::params![&user_id, &id]).map_err(|e| AppError::from(e.to_string()))?;
        Ok(false)
    } else {
        conn.execute("INSERT INTO favorites (user_id, model_id) VALUES (?, ?)", rusqlite::params![&user_id, &id]).map_err(|e| AppError::from(e.to_string()))?;
        Ok(true)
    }
}

/// Read an uploaded asset off disk and return its bytes as base64.
/// The frontend wraps these in a Blob URL so Three.js loaders don't have to
/// `fetch()` a custom-scheme URL (which WebView2 on Windows intercepts
/// differently from WKWebView, leaving the viewer and thumbnail renderer blank).
#[tauri::command]
pub async fn read_file(app: AppHandle, path: String) -> Result<tauri::ipc::Response, AppError> {
    let app_data_dir = app.path().app_data_dir().map_err(|e| AppError::from(e.to_string()))?;
    let uploads_dir = app_data_dir.join("uploads");

    // Resolve the path using the shared path_util. Handles all scheme variants,
    // URL decoding, canonicalization, and containment checking.
    let canonical_file = resolve_upload_relative_path(&path, &uploads_dir)?;

    if !canonical_file.is_file() {
        return Err(AppError::from("Access denied".to_string()));
    }

    // Bound per-request memory before reading: the IPC response hands the
    // whole body to the webview in one piece, so an oversized file would
    // load entirely into RAM. Same cap the asset protocol uses.
    let meta = fs::metadata(&canonical_file).map_err(|e| AppError::from(e.to_string()))?;
    if meta.len() > MAX_ASSET_BYTES {
        return Err(AppError::from(format!(
            "File too large to read ({} bytes, limit {} bytes)",
            meta.len(),
            MAX_ASSET_BYTES
        )));
    }

    let content = fs::read(&canonical_file).map_err(|e| AppError::from(e.to_string()))?;
    Ok(tauri::ipc::Response::new(content))
}

/// Persist a downloaded asset to a user-chosen path.
///
/// The native save dialog runs on the main thread and returns a path the user
/// picked. Writing the file ourselves (rather than relying on a blob-URL anchor
/// click) is the only reliable way to trigger a real download in a Tauri
/// WebView — on Linux AppImage the anchor click silently does nothing, which
/// is why the Download button appeared to be dead.
#[tauri::command]
pub async fn save_downloaded_file(
    app: AppHandle,
    source_path: String,
    dest_path: String,
) -> Result<(), AppError> {
    let app_data_dir = app.path().app_data_dir().map_err(|e| AppError::from(e.to_string()))?;
    let uploads_dir = app_data_dir.join("uploads");

    // Resolve the source using the shared path_util. Handles all scheme variants,
    // URL decoding, canonicalization, and containment checking.
    let canonical_file = resolve_upload_relative_path(&source_path, &uploads_dir)?;

    if !canonical_file.is_file() {
        return Err(AppError::from("Access denied".to_string()));
    }

    // The parent directory of the user's chosen path may not exist yet.
    if let Some(parent) = std::path::Path::new(&dest_path).parent() {
        fs::create_dir_all(parent).map_err(|e| AppError::from(e.to_string()))?;
    }
    fs::copy(&canonical_file, &dest_path).map_err(|e| AppError::from(e.to_string()))?;
    Ok(())
}

#[tauri::command]
pub async fn save_thumbnail(app: AppHandle, id: String, image_base64: String) -> Result<String, AppError> {
    if !is_safe_id(&id) {
        return Err(AppError::from("Invalid model ID".to_string()));
    }
    let conn = get_db_connection(&app).map_err(|e| AppError::from(e.to_string()))?;

    // Decode base64
    let image_data = general_purpose::STANDARD.decode(&image_base64).map_err(|e| AppError::from(e.to_string()))?;

    // Save thumbnail to uploads/thumbnails/<id>.png
    let app_data = app.path().app_data_dir().map_err(|e| AppError::from(e.to_string()))?;
    let uploads_dir = app_data.join("uploads");
    let thumbnails_dir = uploads_dir.join("thumbnails");
    fs::create_dir_all(&thumbnails_dir).map_err(|e| AppError::from(e.to_string()))?;
    let thumbnail_path = thumbnails_dir.join(format!("{}.png", id));
    fs::write(&thumbnail_path, &image_data).map_err(|e| AppError::from(e.to_string()))?;

    // Store public path so the asset protocol can serve it
    let public_path = format!("/uploads/thumbnails/{}.png", id);

    // Update model
    let now = chrono::Utc::now().to_rfc3339();
    let rows = conn.execute(
        "UPDATE models SET thumbnail_path = ?, thumbnail_status = 'completed', updated_at = ? WHERE id = ?",
        rusqlite::params![&public_path, &now, &id],
    ).map_err(|e| AppError::from(e.to_string()))?;
    if rows == 0 {
        // No such model: don't leave an orphaned thumbnail file behind.
        let _ = fs::remove_file(&thumbnail_path);
        return Err(AppError::from("Model not found".to_string()));
    }

    Ok(public_path)
}
