package com.fivedragon.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import com.fasterxml.jackson.databind.Module;
import com.fasterxml.jackson.databind.module.SimpleModule;
import com.fivedragon.game.event.BalanceChanged;
import com.fivedragon.game.event.CardDealt;
import com.fivedragon.game.event.CardRevealed;
import com.fivedragon.game.event.DealerBlackjack;
import com.fivedragon.game.event.DealerBusted;
import com.fivedragon.game.event.DealerDrew;
import com.fivedragon.game.event.DealerFiveDragon;
import com.fivedragon.game.event.DealerHoleRevealed;
import com.fivedragon.game.event.DealerStood;
import com.fivedragon.game.event.DeckReshuffled;
import com.fivedragon.game.event.FiveDragonFormed;
import com.fivedragon.game.event.GameEvent;
import com.fivedragon.game.event.GameStarted;
import com.fivedragon.game.event.HandBusted;
import com.fivedragon.game.event.HandSettled;
import com.fivedragon.game.event.HandStood;
import com.fivedragon.game.event.JackFormed;
import com.fivedragon.game.event.MultiplierChanged;
import com.fivedragon.game.event.OperationTimedOut;
import com.fivedragon.game.event.PhaseChanged;

/**
 * sealed 事件模型的 Jackson 多态序列化配置。
 *
 * <p>引擎本身不携带任何 Jackson 注解，保持对序列化框架零依赖；
 * 序列化格式统一为 { "type": "...", ...fields }，前端按 type 分发。
 * 未来切换 WebSocket 时可直接复用。</p>
 */
@Configuration
public class EventJacksonConfig {

    @JsonTypeInfo(use = JsonTypeInfo.Id.NAME, include = JsonTypeInfo.As.PROPERTY,
            property = "type", visible = true)
    @JsonSubTypes({
            @JsonSubTypes.Type(value = GameStarted.class, name = "GameStarted"),
            @JsonSubTypes.Type(value = PhaseChanged.class, name = "PhaseChanged"),
            @JsonSubTypes.Type(value = CardDealt.class, name = "CardDealt"),
            @JsonSubTypes.Type(value = CardRevealed.class, name = "CardRevealed"),
            @JsonSubTypes.Type(value = MultiplierChanged.class, name = "MultiplierChanged"),
            @JsonSubTypes.Type(value = HandStood.class, name = "HandStood"),
            @JsonSubTypes.Type(value = HandBusted.class, name = "HandBusted"),
            @JsonSubTypes.Type(value = JackFormed.class, name = "JackFormed"),
            @JsonSubTypes.Type(value = FiveDragonFormed.class, name = "FiveDragonFormed"),
            @JsonSubTypes.Type(value = OperationTimedOut.class, name = "OperationTimedOut"),
            @JsonSubTypes.Type(value = DealerHoleRevealed.class, name = "DealerHoleRevealed"),
            @JsonSubTypes.Type(value = DealerDrew.class, name = "DealerDrew"),
            @JsonSubTypes.Type(value = DealerStood.class, name = "DealerStood"),
            @JsonSubTypes.Type(value = DealerBusted.class, name = "DealerBusted"),
            @JsonSubTypes.Type(value = DealerFiveDragon.class, name = "DealerFiveDragon"),
            @JsonSubTypes.Type(value = DealerBlackjack.class, name = "DealerBlackjack"),
            @JsonSubTypes.Type(value = HandSettled.class, name = "HandSettled"),
            @JsonSubTypes.Type(value = BalanceChanged.class, name = "BalanceChanged"),
            @JsonSubTypes.Type(value = DeckReshuffled.class, name = "DeckReshuffled")
    })
    abstract static class GameEventMixin {
    }

    @Bean
    public Module gameEventMixinModule() {
        SimpleModule module = new SimpleModule("gameEventMixin");
        module.setMixInAnnotation(GameEvent.class, GameEventMixin.class);
        return module;
    }
}
