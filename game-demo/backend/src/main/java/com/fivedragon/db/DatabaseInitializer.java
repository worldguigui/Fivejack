package com.fivedragon.db;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.Statement;

import javax.sql.DataSource;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import jakarta.annotation.PostConstruct;

/**
 * SQLite 建表与初始化（WAL 模式）。
 *
 * <p>不用 Flyway：表结构只有两张、以 CREATE TABLE IF NOT EXISTS 幂等建表，
 * 避免为小内存服务器引入额外依赖。WAL 是库文件的持久属性，设置一次即可。</p>
 */
@Component
public class DatabaseInitializer {

    private final DataSource dataSource;
    /** JDBC URL 直接取配置（连接建立前目录可能尚不存在，不能靠连接元数据获取）。 */
    private final String jdbcUrl;

    public DatabaseInitializer(DataSource dataSource,
                               @Value("${spring.datasource.url:}") String jdbcUrl) {
        this.dataSource = dataSource;
        this.jdbcUrl = jdbcUrl;
    }

    @PostConstruct
    public void initialize() throws Exception {
        ensureParentDir();
        try (Connection conn = dataSource.getConnection(); Statement stmt = conn.createStatement()) {
            stmt.execute("PRAGMA journal_mode=WAL");
            stmt.execute("""
                    CREATE TABLE IF NOT EXISTS users (
                        uid TEXT PRIMARY KEY,
                        nickname TEXT NOT NULL,
                        balance INTEGER NOT NULL DEFAULT 5000,
                        token TEXT,
                        username TEXT,
                        password_hash TEXT,
                        created_ms INTEGER NOT NULL,
                        last_seen_ms INTEGER NOT NULL
                    )""");
            // 旧库迁移：游客账号表没有 username / password_hash 列时补上（幂等）
            addColumnIfMissing(stmt, "users", "username", "username TEXT");
            addColumnIfMissing(stmt, "users", "password_hash", "password_hash TEXT");
            stmt.execute("CREATE INDEX IF NOT EXISTS idx_users_token ON users(token)");
            stmt.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username "
                    + "ON users(username) WHERE username IS NOT NULL");
            stmt.execute("""
                    CREATE TABLE IF NOT EXISTS game_records (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        uid TEXT NOT NULL,
                        game_id TEXT NOT NULL,
                        room_id TEXT NOT NULL,
                        role TEXT NOT NULL,
                        hand_count INTEGER NOT NULL,
                        net_profit INTEGER NOT NULL,
                        balance_after INTEGER NOT NULL,
                        settled_ms INTEGER NOT NULL
                    )""");
            stmt.execute("CREATE INDEX IF NOT EXISTS idx_records_uid ON game_records(uid, settled_ms)");
        }
    }

    /** SQLite 无 ADD COLUMN IF NOT EXISTS，用 PRAGMA table_info 幂等补列。 */
    private void addColumnIfMissing(Statement stmt, String table, String column, String ddl) throws Exception {
        try (var rs = stmt.executeQuery("PRAGMA table_info(" + table + ")")) {
            while (rs.next()) {
                if (column.equals(rs.getString("name"))) {
                    return;
                }
            }
        }
        stmt.execute("ALTER TABLE " + table + " ADD COLUMN " + ddl);
    }

    private void ensureParentDir() throws Exception {
        if (jdbcUrl.startsWith("jdbc:sqlite:")) {
            String file = jdbcUrl.substring("jdbc:sqlite:".length());
            if (!file.isBlank() && !file.startsWith("file:") && !file.contains(":memory:")
                    && file.contains("/")) {
                Path parent = Path.of(file).toAbsolutePath().getParent();
                if (parent != null) {
                    Files.createDirectories(parent);
                }
            }
        }
    }
}
