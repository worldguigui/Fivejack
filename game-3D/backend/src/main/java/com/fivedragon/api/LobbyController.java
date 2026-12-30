package com.fivedragon.api;

import java.util.List;
import java.util.Map;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.fivedragon.db.AccountService;
import com.fivedragon.db.GameRecord;
import com.fivedragon.db.GuestAuthService;
import com.fivedragon.db.RecordDao;
import com.fivedragon.db.UserDao;
import com.fivedragon.db.UserRecord;

/**
 * 大厅 HTTP API：游客登录、战绩查询、排行榜。
 */
@RestController
@RequestMapping("/api")
public class LobbyController {

    private final GuestAuthService guestAuthService;
    private final AccountService accountService;
    private final UserDao userDao;
    private final RecordDao recordDao;

    public LobbyController(GuestAuthService guestAuthService, AccountService accountService,
                           UserDao userDao, RecordDao recordDao) {
        this.guestAuthService = guestAuthService;
        this.accountService = accountService;
        this.userDao = userDao;
        this.recordDao = recordDao;
    }

    /** 游客登录：昵称换 uid + token（已有账号用 token 续期 lastSeen）。 */
    @PostMapping("/auth/guest")
    public GuestAuthService.AuthResult guest(@RequestBody Map<String, String> body) {
        return guestAuthService.guest(body.get("nickname"));
    }

    /** 注册账号：用户名 + 密码（+ 可选昵称），注册即登录。 */
    @PostMapping("/auth/register")
    public GuestAuthService.AuthResult register(@RequestBody Map<String, String> body) {
        return accountService.register(body.get("username"), body.get("password"), body.get("nickname"));
    }

    /** 账号登录：用户名 + 密码。 */
    @PostMapping("/auth/login")
    public GuestAuthService.AuthResult login(@RequestBody Map<String, String> body) {
        return accountService.login(body.get("username"), body.get("password"));
    }

    /** 本人战绩（按 token 鉴权）。 */
    @GetMapping("/records")
    public Map<String, Object> records(@RequestParam String token,
                                       @RequestParam(defaultValue = "20") int limit) {
        UserRecord user = requireUser(token);
        List<GameRecord> records = recordDao.listByUid(user.uid(), Math.min(Math.max(limit, 1), 100));
        return Map.of("uid", user.uid(), "nickname", user.nickname(),
                "balance", user.balance(), "records", records);
    }

    /** 余额排行榜。 */
    @GetMapping("/leaderboard")
    public Map<String, Object> leaderboard(@RequestParam(defaultValue = "10") int limit) {
        return Map.of("top", userDao.topByBalance(Math.min(Math.max(limit, 1), 50)));
    }

    private UserRecord requireUser(String token) {
        UserRecord user = guestAuthService.auth(token);
        if (user == null) {
            throw new com.fivedragon.game.action.GameRuleException(
                    com.fivedragon.game.action.GameRuleException.GAME_FINISHED, "token 无效，请重新登录");
        }
        return user;
    }
}
