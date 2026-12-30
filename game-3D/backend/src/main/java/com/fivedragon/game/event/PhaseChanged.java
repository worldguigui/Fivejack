package com.fivedragon.game.event;

/** 阶段流转。 */
public record PhaseChanged(
        String oldPhase,
        String newPhase
) implements GameEvent {
}
