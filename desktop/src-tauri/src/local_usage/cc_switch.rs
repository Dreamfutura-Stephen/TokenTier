//! CC Switch's committed request ledger, including WAL entries. No configuration,
//! credentials, message bodies, error text, cost estimates or daily rollups.
use super::{merge::import_label, External};
use crate::usage_parser::{fingerprint, Event};
use std::{collections::BTreeSet, io, path::Path};

pub(super) fn read(
    path: &Path,
    warnings: &mut BTreeSet<&'static str>,
) -> io::Result<Vec<External>> {
    match path.symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(vec![]),
        Ok(meta) if !meta.is_file() => return Ok(vec![]),
        Err(e) => return Err(e),
        _ => {}
    }
    let db = sqlite::Database::open(path, sqlite::READONLY)?;
    db.run("PRAGMA trusted_schema=OFF")?;
    // Only ordinary, stored tables. In particular, never execute a view in place
    // of the ledger. Alternate layouts are reported instead of looking empty.
    let mut table = db.query(
        "SELECT 1 FROM sqlite_master WHERE type='table'
         AND name='proxy_request_logs' AND rootpage>0",
    )?;
    if !table.next()? {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut schema = db.query("PRAGMA table_info(proxy_request_logs)")?;
    let mut columns = BTreeSet::new();
    while schema.next()? {
        if let Some(name) = schema.text(1) {
            columns.insert(name.to_owned());
        }
    }
    // Missing required columns cause a prepare error. Only our own literal
    // identifiers enter the query, never names read from the database.
    let optional = [
        "session_id",
        "data_source",
        "provider_id",
        "provider_type",
        "request_model",
        "latency_ms",
        "first_token_ms",
        "input_token_semantics",
    ]
    .map(|name| if columns.contains(name) { name } else { "NULL" });
    let mut rows = db.query(&format!(
        "SELECT request_id,app_type,created_at,model,input_tokens,output_tokens,
                cache_read_tokens,cache_creation_tokens,status_code,{}
         FROM proxy_request_logs",
        optional.join(",")
    ))?;
    let mut logs = Vec::new();
    while rows.next()? {
        if let Some(log) = parse(&rows) {
            logs.push(log);
        } else {
            warnings.insert("cc_switch_partial");
        }
    }
    Ok(logs)
}

// v4.0.54 services/sql_helpers.rs. Legacy inclusive rows include only reads;
// semantics=1 includes reads and writes, 2 stores fresh input for every app.
fn fresh_input(app: &str, semantics: u64, input: u64, read: u64, write: u64) -> Option<u64> {
    if semantics > 2 {
        return None;
    }
    let cached = match (app, semantics) {
        ("codex" | "gemini" | "grokbuild" | "agy", 0) => read,
        ("codex" | "gemini" | "grokbuild" | "agy", 1) => read.checked_add(write)?,
        _ => 0,
    };
    Some(input.checked_sub(cached).unwrap_or(input))
}

fn label(value: &str) -> Option<String> {
    import_label(value).map(str::to_owned)
}

fn parse(row: &sqlite::Rows<'_>) -> Option<External> {
    let id = fingerprint(row.text(0)?);
    let app = row.text(1)?;
    let agent = match app {
        "mcode" | "minimax-code" => "minimax".into(),
        "claude-desktop" | "claude-code" | "claudecode" => "claude".into(),
        "codex-desktop" => "codex".into(),
        "deepseek-harness" => "dsh".into(),
        _ => label(app)?,
    };
    let timestamp_secs = row.number(2).filter(|n| (1..10_000_000_000).contains(n))?;
    let model = row
        .text(3)
        .and_then(label)
        .unwrap_or_else(|| "unknown".into());
    let read = row.number(6)?;
    let write = row.number(7)?;
    let input = fresh_input(
        app,
        row.number(16).unwrap_or(0),
        row.number(4)?,
        read,
        write,
    )?;
    let output = row.number(5)?;
    let total = input
        .checked_add(output)?
        .checked_add(read)?
        .checked_add(write)?;
    if total > (1 << 53) - 1 {
        return None;
    }
    let status = u16::try_from(row.number(8)?).ok()?;
    if status != 0 && !(100..=599).contains(&status) {
        return None;
    }
    let provider_id = row.text(11);
    let provider_type = row.text(12);
    let from_session = match row.text(10) {
        Some(source) => source != "proxy",
        None => [provider_id, provider_type]
            .into_iter()
            .flatten()
            .any(|v| v.ends_with("_session")),
    };
    // Session importer identifiers stand for the source, not an account.
    let (provider, account) = if from_session {
        (None, None)
    } else {
        (provider_type.and_then(label), provider_id.map(fingerprint))
    };
    let mut event = Event {
        timestamp_secs,
        model,
        provider,
        ..Event::default()
    };
    // CC Switch stores zeros even if the upstream never supplied usage.
    if total > 0 {
        event.input = Some(input);
        event.output = Some(output);
        event.cache_read = Some(read);
        event.cache_write = Some(write);
        event.total = Some(total);
    }
    Some(External {
        id,
        agent,
        event,
        status,
        from_session,
        account,
        session: row.text(9).map(fingerprint),
        requested_model: row.text(13).and_then(label),
        latency: row.number(14).unwrap_or_default(),
        first_token: row.number(15),
        // CC Switch generates its own request IDs; never treat them as
        // provider response IDs across different collectors.
        response: None,
    })
}

// A small read-only adapter to system SQLite. Each query owns its statement
// and borrows the connection. No CLI install, shell or extension loading.
mod sqlite {
    use std::{
        ffi::{c_char, c_int, c_void, CString},
        io,
        path::Path,
        ptr,
    };

    pub(super) const READONLY: c_int = 1;
    const ROW: c_int = 100;
    const DONE: c_int = 101;
    const INTEGER: c_int = 1;
    const TEXT: c_int = 3;

    #[cfg_attr(windows, link(name = "winsqlite3", kind = "raw-dylib"))]
    #[cfg_attr(not(windows), link(name = "sqlite3"))]
    unsafe extern "C" {
        fn sqlite3_open_v2(
            path: *const c_char,
            out: *mut *mut c_void,
            flags: c_int,
            vfs: *const c_char,
        ) -> c_int;
        fn sqlite3_close(db: *mut c_void) -> c_int;
        fn sqlite3_prepare_v2(
            db: *mut c_void,
            sql: *const c_char,
            len: c_int,
            out: *mut *mut c_void,
            tail: *mut *const c_char,
        ) -> c_int;
        fn sqlite3_finalize(stmt: *mut c_void) -> c_int;
        fn sqlite3_step(stmt: *mut c_void) -> c_int;
        fn sqlite3_column_type(stmt: *mut c_void, col: c_int) -> c_int;
        fn sqlite3_column_text(stmt: *mut c_void, col: c_int) -> *const u8;
        fn sqlite3_column_bytes(stmt: *mut c_void, col: c_int) -> c_int;
        fn sqlite3_column_int64(stmt: *mut c_void, col: c_int) -> i64;
    }

    pub(super) struct Database(*mut c_void);

    impl Database {
        pub(super) fn open(path: &Path, flags: c_int) -> io::Result<Self> {
            let filename = CString::new(path.to_str().ok_or(io::ErrorKind::InvalidInput)?)?;
            let mut db = ptr::null_mut();
            // SAFETY: NUL-terminated UTF-8 path. SQLite may allocate a handle
            // even on failure, so take ownership before checking the result.
            let rc = unsafe { sqlite3_open_v2(filename.as_ptr(), &mut db, flags, ptr::null()) };
            let db = Self(db);
            if rc != 0 || db.0.is_null() {
                return Err(io::Error::other("CC Switch unavailable"));
            }
            Ok(db)
        }

        pub(super) fn query(&self, sql: &str) -> io::Result<Rows<'_>> {
            let sql = CString::new(sql)?;
            let mut stmt = ptr::null_mut();
            // SAFETY: the DB and input string are valid through prepare_v2,
            // which copies the SQL. On error SQLite sets stmt to null.
            let rc =
                unsafe { sqlite3_prepare_v2(self.0, sql.as_ptr(), -1, &mut stmt, ptr::null_mut()) };
            if rc != 0 || stmt.is_null() {
                return Err(io::ErrorKind::InvalidData.into());
            }
            Ok(Rows { stmt, _db: self })
        }

        pub(super) fn run(&self, sql: &str) -> io::Result<()> {
            let mut stmt = self.query(sql)?;
            while stmt.next()? {}
            Ok(())
        }
    }

    pub(super) struct Rows<'a> {
        stmt: *mut c_void,
        _db: &'a Database,
    }

    impl Rows<'_> {
        pub(super) fn next(&mut self) -> io::Result<bool> {
            // SAFETY: the prepared statement and owning DB are live.
            match unsafe { sqlite3_step(self.stmt) } {
                ROW => Ok(true),
                DONE => Ok(false),
                _ => Err(io::Error::other("CC Switch query unavailable")),
            }
        }

        pub(super) fn number(&self, col: c_int) -> Option<u64> {
            // SAFETY: all callers read a fixed projected column on a live row.
            unsafe {
                if sqlite3_column_type(self.stmt, col) != INTEGER {
                    return None;
                }
                u64::try_from(sqlite3_column_int64(self.stmt, col)).ok()
            }
        }

        pub(super) fn text(&self, col: c_int) -> Option<&str> {
            // SAFETY: no conversions on typed columns; SQLite keeps these
            // UTF-8 bytes live until step/finalize, both requiring &mut self.
            unsafe {
                if sqlite3_column_type(self.stmt, col) != TEXT {
                    return None;
                }
                let text = sqlite3_column_text(self.stmt, col);
                let len = sqlite3_column_bytes(self.stmt, col);
                if text.is_null() || !(1..=4096).contains(&len) {
                    return None;
                }
                std::str::from_utf8(std::slice::from_raw_parts(text, len as usize)).ok()
            }
        }
    }

    impl Drop for Rows<'_> {
        fn drop(&mut self) {
            unsafe {
                sqlite3_finalize(self.stmt);
            }
        }
    }

    impl Drop for Database {
        fn drop(&mut self) {
            unsafe {
                sqlite3_close(self.0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        path::PathBuf,
        time::{SystemTime, UNIX_EPOCH},
    };

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let dir = std::env::temp_dir().join(format!("cc-{}-{stamp}", std::process::id()));
            fs::create_dir(&dir).unwrap();
            Self(dir.join("cc-switch.db"))
        }
        fn create(&self) -> sqlite::Database {
            sqlite::Database::open(&self.0, 2 | 4).unwrap() // READWRITE | CREATE
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(self.0.parent().unwrap());
        }
    }

    #[test]
    fn retained_proxies_survive_rotation_without_duplicate_calls_or_revoked_sources() {
        use crate::local_usage::{sources, Cache, Snapshot};
        let fixture = Fixture::new();
        let db = fixture.create();
        db.run(
            "CREATE TABLE proxy_request_logs (
            request_id TEXT PRIMARY KEY, app_type TEXT, created_at INTEGER, model TEXT,
            input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER,
            cache_creation_tokens INTEGER, status_code INTEGER)",
        )
        .unwrap();
        db.run(
            "INSERT INTO proxy_request_logs VALUES
            ('request-secret','codex',1700000000,'gpt-5',40,3,0,0,200),
            ('r2','claude',1700000010,'opus',40,3,0,0,200)",
        )
        .unwrap();
        let magpie = fixture.0.with_file_name("usage.jsonl");
        let first = r#"{"t":1700000000,"agent":"codex","status":200,"model":"gpt-5","in":40,"out":3,"session":"private-session","providerAccount":"private-account","prompt":"private-text"}"#;
        fs::write(&magpie, format!("{first}\n{first}")).unwrap();
        let read = |cache: &mut Cache, allow: [bool; 2]| {
            let mut snapshot = Snapshot::default();
            let prefs = serde_json::from_value(serde_json::json!({
                "onboarded":true, "magpie":allow[0], "cc_switch":allow[1]
            }))
            .unwrap();
            sources::append(
                &mut snapshot,
                &mut cache.imports,
                [magpie.clone(), fixture.0.clone()],
                prefs,
                &fixture.0.with_file_name("usage-v1.json"),
            );
            snapshot
        };
        let mut cache = Cache::default();
        assert_eq!(read(&mut cache, [true, true]).logs.len(), 2);
        db.run("DELETE FROM proxy_request_logs").unwrap();
        fs::write(
            &magpie,
            r#"{"t":1700000020,"agent":"codex","status":200,"model":"gpt-5","in":40,"out":9}"#,
        )
        .unwrap();
        assert_eq!(read(&mut cache, [true, true]).logs.len(), 3);
        drop(db);
        fs::remove_file(&magpie).unwrap();
        fs::remove_file(&fixture.0).unwrap();
        let mut restarted = Cache::default();
        assert_eq!(read(&mut restarted, [true, true]).logs.len(), 3);
        assert_eq!(read(&mut restarted, [false, true]).logs.len(), 2);
        assert_eq!(read(&mut restarted, [true, false]).logs.len(), 2);
        assert!(read(&mut restarted, [false, false]).logs.is_empty());
        for name in ["magpie-v1.json", "cc-switch-v1.json"] {
            let saved = fs::read_to_string(fixture.0.with_file_name(name)).unwrap();
            assert!(!saved.contains("private-") && !saved.contains("request-secret"));
            sources::validate_imports(saved.as_bytes()).unwrap();
        }
    }

    #[test]
    fn normalizes_cached_input_exactly_once() {
        for app in ["codex", "gemini", "grokbuild", "agy"] {
            assert_eq!(fresh_input(app, 0, 100, 40, 20), Some(60));
            assert_eq!(fresh_input(app, 1, 100, 40, 20), Some(40));
            assert_eq!(fresh_input(app, 2, 100, 40, 20), Some(100));
        }
        assert_eq!(fresh_input("claude", 1, 100, 40, 20), Some(100));
        assert_eq!(fresh_input("codex", 1, 10, 40, 20), Some(10));
        assert_eq!(fresh_input("codex", 9, 100, 40, 20), None);
    }

    #[test]
    fn reads_only_committed_requests_with_source_and_no_billed_cost() {
        let fixture = Fixture::new();
        let db = fixture.create();
        db.run("PRAGMA journal_mode=WAL").unwrap();
        db.run(
            "CREATE TABLE proxy_request_logs (
            request_id TEXT PRIMARY KEY, app_type TEXT, created_at INTEGER, model TEXT,
            input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER,
            cache_creation_tokens INTEGER, status_code INTEGER, session_id TEXT, data_source TEXT,
            provider_id TEXT, provider_type TEXT, request_model TEXT, latency_ms INTEGER,
            first_token_ms INTEGER, input_token_semantics INTEGER, total_cost_usd TEXT
        )",
        )
        .unwrap();
        db.run("INSERT INTO proxy_request_logs VALUES
           ('r1','codex',1700000000,'gpt-5',100,3,40,20,200,'sid','proxy','private','openai','alias',16,3,1,'8.12'),
           ('r2','mcode',1700000001,'deepseek',1,2,3,4,200,'sid2','mcode_session','fake','session','deepseek',0,NULL,2,'0'),
           ('r3','claude-desktop',1700000002,'sk-secret',0,0,0,0,502,NULL,'proxy','private',NULL,'sk-secret',0,NULL,2,'0')").unwrap();
        db.run("BEGIN").unwrap();
        db.run("DELETE FROM proxy_request_logs").unwrap();
        let mut warnings = BTreeSet::new();
        let logs = read(&fixture.0, &mut warnings).unwrap();
        assert!(warnings.is_empty());
        assert_eq!(logs.len(), 3);
        let log = logs.iter().find(|log| log.id == fingerprint("r1")).unwrap();
        assert!(!log.from_session);
        assert_eq!(log.account, Some(fingerprint("private")));
        assert_eq!(log.session, Some(fingerprint("sid")));
        assert_eq!(log.event.input, Some(40));
        assert_eq!(log.event.total, Some(103));
        assert!(log.event.bill.is_none());
        assert_eq!(log.first_token, Some(3));
        assert_eq!(log.requested_model.as_deref(), Some("alias"));
        let imported = logs.iter().find(|log| log.from_session).unwrap();
        assert_eq!(imported.agent, "minimax");
        assert_eq!(imported.account, None);
        assert_eq!(imported.event.total, Some(10));
        let failed = logs.iter().find(|log| log.status == 502).unwrap();
        assert!(!failed.event.has_tokens());
        assert_eq!(failed.event.model, "unknown");
        assert_eq!(failed.requested_model, None);
        db.run("ROLLBACK").unwrap();
        let readonly = sqlite::Database::open(&fixture.0, sqlite::READONLY).unwrap();
        assert!(readonly.run("DELETE FROM proxy_request_logs").is_err());
    }

    #[test]
    fn missing_unsupported_legacy_and_partial_databases_are_distinct() {
        let fixture = Fixture::new();
        let mut warnings = BTreeSet::new();
        assert!(read(&fixture.0, &mut warnings).unwrap().is_empty());
        assert!(!fixture.0.exists());
        let db = fixture.create();
        db.run("CREATE TABLE usage_daily_rollups(request_count INTEGER)")
            .unwrap();
        assert!(read(&fixture.0, &mut warnings).is_err());
        db.run(
            "CREATE TABLE proxy_request_logs (
           app_type TEXT, request_id TEXT PRIMARY KEY, status_code INTEGER, created_at INTEGER,
           model TEXT, input_tokens INTEGER, output_tokens INTEGER,
           cache_read_tokens INTEGER, cache_creation_tokens INTEGER)",
        )
        .unwrap();
        db.run(
            "INSERT INTO proxy_request_logs VALUES
             ('codex','r4',200,1700000000,'gpt-5',100,2,40,10),
             ('codex','r5',200,1700000000,'gpt-5',-1,2,40,10)",
        )
        .unwrap();
        let rows = read(&fixture.0, &mut warnings).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].event.total, Some(112));
        assert!(warnings.contains("cc_switch_partial"));
    }

    #[test]
    #[ignore = "requires an existing CC Switch usage database"]
    fn live_usage() {
        let mut warnings = BTreeSet::new();
        let rows = read(
            &crate::home_dir_path()
                .unwrap()
                .join(".cc-switch/cc-switch.db"),
            &mut warnings,
        )
        .unwrap();
        println!(
            "CC Switch rows: {}, session: {}, warnings: {}",
            rows.len(),
            rows.iter().filter(|r| r.from_session).count(),
            warnings.len()
        );
        assert!(!rows.is_empty());
    }
}
