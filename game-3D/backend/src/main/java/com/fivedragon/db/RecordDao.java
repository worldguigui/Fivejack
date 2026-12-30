package com.fivedragon.db;

import java.util.List;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 战绩表访问（JdbcClient，无 ORM）。 */
@Repository
public class RecordDao {

    private final JdbcClient jdbc;

    public RecordDao(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public void insert(GameRecord record) {
        jdbc.sql("""
                        INSERT INTO game_records (uid, game_id, room_id, role, hand_count, net_profit,
                            balance_after, settled_ms)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)""")
                .params(record.uid(), record.gameId(), record.roomId(), record.role(),
                        record.handCount(), record.netProfit(), record.balanceAfter(),
                        record.settledMs())
                .update();
    }

    /** 某玩家最近的对局（新→旧）。 */
    public List<GameRecord> listByUid(String uid, int limit) {
        return jdbc.sql("""
                        SELECT id, uid, game_id, room_id, role, hand_count, net_profit,
                            balance_after, settled_ms
                        FROM game_records WHERE uid = ? ORDER BY settled_ms DESC, id DESC LIMIT ?""")
                .params(uid, limit)
                .query((rs, n) -> new GameRecord(rs.getLong("id"), rs.getString("uid"),
                        rs.getString("game_id"), rs.getString("room_id"), rs.getString("role"),
                        rs.getInt("hand_count"), rs.getLong("net_profit"),
                        rs.getLong("balance_after"), rs.getLong("settled_ms")))
                .list();
    }
}
