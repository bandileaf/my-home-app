use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use crate::core::system::read_str_field;

pub const ROOM_ID: &str = "11111111-1111-1111-1111-111111111111";
pub const MIN_PLAYERS: usize = 3;
pub const PHASE_WAITING: &str = "waiting";
pub const PHASE_PLAYING: &str = "playing";
pub const PHASE_ENDED: &str = "ended";
pub const RESULT_CITIZENS_WIN: &str = "citizens_win";
pub const RESULT_LIAR_WIN: &str = "liar_win";

#[derive(Debug, Clone, PartialEq)]
pub struct Participant {
    pub user_id: String,
    pub joined_at: i64,
    pub in_round: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Vote {
    pub user_id: String,
    pub target_user_id: String,
    pub voted_at: i64,
    pub confirmed: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Room {
    pub id: String,
    pub phase: String,
    pub participants: Vec<Participant>,
    pub word: Option<String>,
    pub liar_user_id: Option<String>,
    pub votes: Vec<Vote>,
    pub result: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, PartialEq)]
pub enum LeaveOutcome {
    NotMember,
    Removed,
    Reset,
    Empty,
}

pub fn create_room(user_id: &str, now: i64) -> Room {
    Room {
        id: ROOM_ID.to_string(),
        phase: PHASE_WAITING.to_string(),
        participants: vec![Participant { user_id: user_id.to_string(), joined_at: now, in_round: false }],
        word: None,
        liar_user_id: None,
        votes: Vec::new(),
        result: None,
        created_at: now,
        updated_at: now,
    }
}

fn touch(room: &mut Room, now: i64) {
    room.updated_at = now.max(room.updated_at + 1);
}

fn reset_to_waiting(room: &mut Room) {
    room.phase = PHASE_WAITING.to_string();
    room.word = None;
    room.liar_user_id = None;
    room.votes.clear();
    room.result = None;
    for p in room.participants.iter_mut() { p.in_round = false; }
}

fn is_player(room: &Room, user_id: &str) -> bool {
    room.participants.iter().any(|p| p.user_id == user_id && p.in_round)
}

pub fn join_room(room: &mut Room, user_id: &str, now: i64) -> bool {
    if room.participants.iter().any(|p| p.user_id == user_id) { return false; }
    room.participants.push(Participant { user_id: user_id.to_string(), joined_at: now, in_round: false });
    touch(room, now);
    true
}

pub fn leave_room(room: &mut Room, user_id: &str, now: i64) -> LeaveOutcome {
    let Some(idx) = room.participants.iter().position(|p| p.user_id == user_id) else { return LeaveOutcome::NotMember };
    let was_player = room.participants[idx].in_round;
    room.participants.remove(idx);
    if room.participants.is_empty() {
        touch(room, now);
        return LeaveOutcome::Empty;
    }
    let outcome = if room.phase == PHASE_PLAYING && was_player {
        reset_to_waiting(room);
        LeaveOutcome::Reset
    } else {
        room.votes.retain(|v| v.user_id != user_id && v.target_user_id != user_id);
        LeaveOutcome::Removed
    };
    touch(room, now);
    outcome
}

pub fn start_game(room: &mut Room, user_id: &str, word: &str, liar_pick: usize, now: i64) -> Result<bool, String> {
    if !room.participants.iter().any(|p| p.user_id == user_id) { return Err("참가자가 아닙니다".to_string()); }
    if room.phase == PHASE_PLAYING { return Ok(false); }
    if room.participants.len() < MIN_PLAYERS {
        return Err(format!("{}명 이상 모여야 시작할 수 있습니다", MIN_PLAYERS));
    }
    for p in room.participants.iter_mut() { p.in_round = true; }
    let liar = room.participants[liar_pick % room.participants.len()].user_id.clone();
    room.phase = PHASE_PLAYING.to_string();
    room.word = Some(word.to_string());
    room.liar_user_id = Some(liar);
    room.votes.clear();
    room.result = None;
    touch(room, now);
    Ok(true)
}

pub fn select_vote(room: &mut Room, user_id: &str, target_user_id: &str, now: i64) -> Result<bool, String> {
    if room.phase != PHASE_PLAYING { return Err("투표할 수 있는 단계가 아닙니다".to_string()); }
    if !is_player(room, user_id) { return Err("이번 게임의 참가자가 아닙니다".to_string()); }
    if user_id == target_user_id { return Err("자기 자신에게는 투표할 수 없습니다".to_string()); }
    if !is_player(room, target_user_id) { return Err("투표할 수 없는 대상입니다".to_string()); }
    if let Some(v) = room.votes.iter().find(|v| v.user_id == user_id) {
        if v.confirmed { return Err("이미 투표를 완료했습니다".to_string()); }
        if v.target_user_id == target_user_id { return Ok(false); }
    }
    room.votes.retain(|v| v.user_id != user_id);
    room.votes.push(Vote { user_id: user_id.to_string(), target_user_id: target_user_id.to_string(), voted_at: now, confirmed: false });
    touch(room, now);
    Ok(true)
}

pub fn confirm_vote(room: &mut Room, user_id: &str, now: i64) -> Result<bool, String> {
    if room.phase != PHASE_PLAYING { return Err("투표할 수 있는 단계가 아닙니다".to_string()); }
    if !is_player(room, user_id) { return Err("이번 게임의 참가자가 아닙니다".to_string()); }
    let Some(vote) = room.votes.iter_mut().find(|v| v.user_id == user_id) else {
        return Err("먼저 투표할 사람을 선택하세요".to_string());
    };
    if vote.confirmed { return Ok(false); }
    vote.confirmed = true;
    let players: Vec<&Participant> = room.participants.iter().filter(|p| p.in_round).collect();
    let all_done = players.iter().all(|p| room.votes.iter().any(|v| v.user_id == p.user_id && v.confirmed));
    if all_done { finish_game(room); }
    touch(room, now);
    Ok(true)
}

fn finish_game(room: &mut Room) {
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for v in &room.votes { *counts.entry(v.target_user_id.as_str()).or_insert(0) += 1; }
    let max = counts.values().copied().max().unwrap_or(0);
    let top: Vec<&str> = counts.iter().filter(|(_, &c)| c == max).map(|(k, _)| *k).collect();
    let found = top.len() == 1 && Some(top[0]) == room.liar_user_id.as_deref();
    room.phase = PHASE_ENDED.to_string();
    room.result = Some(if found { RESULT_CITIZENS_WIN } else { RESULT_LIAR_WIN }.to_string());
}

pub fn can_send_message(room: &Room, user_id: &str) -> bool {
    room.phase != PHASE_WAITING && is_player(room, user_id)
}

#[derive(Debug, Clone, Serialize)]
pub struct ParticipantView {
    #[serde(rename = "userId")]
    pub user_id: String,
    #[serde(rename = "inRound")]
    pub in_round: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct VoteView {
    #[serde(rename = "userId")]
    pub user_id: String,
    #[serde(rename = "targetUserId")]
    pub target_user_id: String,
    pub confirmed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct RoomView {
    pub id: String,
    pub phase: String,
    pub participants: Vec<ParticipantView>,
    #[serde(rename = "isPlayer")]
    pub is_player: bool,
    #[serde(rename = "yourRole")]
    pub your_role: Option<String>,
    pub word: Option<String>,
    #[serde(rename = "liarUserId")]
    pub liar_user_id: Option<String>,
    pub votes: Vec<VoteView>,
    pub result: Option<String>,
    #[serde(rename = "canStart")]
    pub can_start: bool,
    #[serde(rename = "minPlayers")]
    pub min_players: usize,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

pub fn build_view(room: &Room, my_id: &str) -> RoomView {
    let me_member = room.participants.iter().any(|p| p.user_id == my_id);
    let me_player = is_player(room, my_id);
    let am_liar = room.liar_user_id.as_deref() == Some(my_id);
    let your_role = if room.phase != PHASE_WAITING && me_player {
        Some(if am_liar { "liar" } else { "citizen" }.to_string())
    } else {
        None
    };
    let word = match room.phase.as_str() {
        PHASE_ENDED => room.word.clone(),
        PHASE_PLAYING if me_player && !am_liar => room.word.clone(),
        _ => None,
    };
    RoomView {
        id: room.id.clone(),
        phase: room.phase.clone(),
        participants: room.participants.iter().map(|p| ParticipantView { user_id: p.user_id.clone(), in_round: p.in_round }).collect(),
        is_player: me_player,
        your_role,
        word,
        liar_user_id: if room.phase == PHASE_ENDED { room.liar_user_id.clone() } else { None },
        votes: room.votes.iter().map(|v| VoteView { user_id: v.user_id.clone(), target_user_id: v.target_user_id.clone(), confirmed: v.confirmed }).collect(),
        result: room.result.clone(),
        can_start: me_member && room.phase != PHASE_PLAYING && room.participants.len() >= MIN_PLAYERS,
        min_players: MIN_PLAYERS,
        updated_at: room.updated_at,
    }
}

pub fn parse_room(r: &Value) -> Room {
    Room {
        id: read_str_field(r, "id"),
        phase: read_str_field(r, "phase"),
        participants: r["participants"].as_array().map(|a| a.iter().map(|p| Participant {
            user_id: read_str_field(p, "user_id"),
            joined_at: p["joined_at"].as_i64().unwrap_or(0),
            in_round: p["in_round"].as_bool().unwrap_or(false),
        }).collect()).unwrap_or_default(),
        word: r["word"].as_str().map(String::from),
        liar_user_id: r["liar_user_id"].as_str().map(String::from),
        votes: r["votes"].as_array().map(|a| a.iter().map(|v| Vote {
            user_id: read_str_field(v, "user_id"),
            target_user_id: read_str_field(v, "target_user_id"),
            voted_at: v["voted_at"].as_i64().unwrap_or(0),
            confirmed: v["confirmed"].as_bool().unwrap_or(false),
        }).collect()).unwrap_or_default(),
        result: r["result"].as_str().map(String::from),
        created_at: r["created_at"].as_i64().unwrap_or(0),
        updated_at: r["updated_at"].as_i64().unwrap_or(0),
    }
}

pub fn room_body(room: &Room) -> Value {
    json!({
        "phase": room.phase,
        "participants": room.participants.iter().map(|p| json!({
            "user_id": p.user_id, "joined_at": p.joined_at, "in_round": p.in_round,
        })).collect::<Vec<_>>(),
        "word": room.word,
        "liar_user_id": room.liar_user_id,
        "votes": room.votes.iter().map(|v| json!({
            "user_id": v.user_id, "target_user_id": v.target_user_id, "voted_at": v.voted_at, "confirmed": v.confirmed,
        })).collect::<Vec<_>>(),
        "result": room.result,
        "updated_at": room.updated_at,
    })
}

pub fn room_insert_body(room: &Room) -> Value {
    let mut body = room_body(room);
    body["id"] = json!(room.id);
    body["created_at"] = json!(room.created_at);
    body["muted_user_ids"] = json!(Vec::<String>::new());
    body
}

#[cfg(test)]
mod tests {
    use super::*;

    fn room_with(n: usize) -> Room {
        let mut room = create_room("u0", 100);
        for i in 1..n { join_room(&mut room, &format!("u{}", i), 100 + i as i64); }
        room
    }

    fn playing_room(n: usize) -> Room {
        let mut room = room_with(n);
        start_game(&mut room, "u0", "사과", 1, 200).unwrap();
        room
    }

    #[test]
    fn join_is_idempotent_and_marks_observer() {
        let mut room = room_with(2);
        assert!(!join_room(&mut room, "u1", 300));
        assert_eq!(room.participants.len(), 2);
        assert!(room.participants.iter().all(|p| !p.in_round));
    }

    #[test]
    fn start_requires_three_players() {
        let mut room = room_with(2);
        assert!(start_game(&mut room, "u0", "사과", 0, 200).is_err());
        assert_eq!(room.phase, PHASE_WAITING);
        let mut room = room_with(3);
        assert_eq!(start_game(&mut room, "u2", "사과", 0, 200), Ok(true));
        assert_eq!(room.phase, PHASE_PLAYING);
        assert!(room.participants.iter().all(|p| p.in_round));
        assert_eq!(room.liar_user_id.as_deref(), Some("u0"));
    }

    #[test]
    fn start_by_non_member_is_rejected_and_double_start_is_noop() {
        let mut room = room_with(3);
        assert!(start_game(&mut room, "ghost", "사과", 0, 200).is_err());
        assert_eq!(start_game(&mut room, "u0", "사과", 0, 200), Ok(true));
        let before = room.clone();
        assert_eq!(start_game(&mut room, "u1", "바다", 2, 300), Ok(false));
        assert_eq!(room, before);
    }

    #[test]
    fn liar_pick_wraps_around() {
        let mut room = room_with(4);
        start_game(&mut room, "u0", "사과", 6, 200).unwrap();
        assert_eq!(room.liar_user_id.as_deref(), Some("u2"));
    }

    #[test]
    fn vote_moves_and_cannot_target_self_or_observer() {
        let mut room = playing_room(3);
        join_room(&mut room, "late", 250);
        assert!(select_vote(&mut room, "u0", "u0", 300).is_err());
        assert!(select_vote(&mut room, "u0", "late", 300).is_err());
        assert!(select_vote(&mut room, "late", "u0", 300).is_err());
        assert_eq!(select_vote(&mut room, "u0", "u1", 300), Ok(true));
        assert_eq!(select_vote(&mut room, "u0", "u1", 310), Ok(false));
        assert_eq!(select_vote(&mut room, "u0", "u2", 320), Ok(true));
        let mine: Vec<&Vote> = room.votes.iter().filter(|v| v.user_id == "u0").collect();
        assert_eq!(mine.len(), 1);
        assert_eq!(mine[0].target_user_id, "u2");
    }

    #[test]
    fn confirm_needs_a_selection_and_locks_the_vote() {
        let mut room = playing_room(3);
        assert!(confirm_vote(&mut room, "u0", 300).is_err());
        select_vote(&mut room, "u0", "u1", 300).unwrap();
        assert_eq!(confirm_vote(&mut room, "u0", 310), Ok(true));
        assert_eq!(confirm_vote(&mut room, "u0", 320), Ok(false));
        assert!(select_vote(&mut room, "u0", "u2", 330).is_err());
        assert_eq!(room.phase, PHASE_PLAYING);
    }

    #[test]
    fn game_ends_only_when_everyone_confirmed_citizens_win() {
        let mut room = playing_room(3);
        let liar = room.liar_user_id.clone().unwrap();
        let others: Vec<String> = room.participants.iter().map(|p| p.user_id.clone()).filter(|u| *u != liar).collect();
        select_vote(&mut room, &liar, &others[0], 300).unwrap();
        select_vote(&mut room, &others[0], &liar, 300).unwrap();
        select_vote(&mut room, &others[1], &liar, 300).unwrap();
        confirm_vote(&mut room, &liar, 310).unwrap();
        confirm_vote(&mut room, &others[0], 310).unwrap();
        assert_eq!(room.phase, PHASE_PLAYING);
        confirm_vote(&mut room, &others[1], 310).unwrap();
        assert_eq!(room.phase, PHASE_ENDED);
        assert_eq!(room.result.as_deref(), Some(RESULT_CITIZENS_WIN));
    }

    #[test]
    fn tie_or_wrong_target_means_liar_wins() {
        let mut room = playing_room(4);
        let liar = room.liar_user_id.clone().unwrap();
        let ids: Vec<String> = room.participants.iter().map(|p| p.user_id.clone()).collect();
        let innocents: Vec<&String> = ids.iter().filter(|u| **u != liar).collect();
        select_vote(&mut room, &ids[0], if ids[0] == liar { innocents[0] } else { &liar }, 300).unwrap();
        select_vote(&mut room, &ids[1], if ids[1] == liar { innocents[0] } else { &liar }, 300).unwrap();
        select_vote(&mut room, &ids[2], innocents.iter().find(|u| ***u != ids[2]).unwrap(), 300).unwrap();
        select_vote(&mut room, &ids[3], innocents.iter().find(|u| ***u != ids[3]).unwrap(), 300).unwrap();
        for id in &ids { confirm_vote(&mut room, id, 400).unwrap(); }
        assert_eq!(room.phase, PHASE_ENDED);
        let counts: HashMap<&str, usize> = room.votes.iter().fold(HashMap::new(), |mut m, v| { *m.entry(v.target_user_id.as_str()).or_insert(0) += 1; m });
        let max = *counts.values().max().unwrap();
        let tied = counts.values().filter(|&&c| c == max).count() > 1;
        let top_is_liar = counts.iter().any(|(k, &c)| c == max && *k == liar);
        let expected = if !tied && top_is_liar { RESULT_CITIZENS_WIN } else { RESULT_LIAR_WIN };
        assert_eq!(room.result.as_deref(), Some(expected));
    }

    #[test]
    fn restart_after_end_resets_votes_and_result() {
        let mut room = playing_room(3);
        let ids: Vec<String> = room.participants.iter().map(|p| p.user_id.clone()).collect();
        for (i, id) in ids.iter().enumerate() {
            select_vote(&mut room, id, &ids[(i + 1) % 3], 300).unwrap();
            confirm_vote(&mut room, id, 310).unwrap();
        }
        assert_eq!(room.phase, PHASE_ENDED);
        assert_eq!(start_game(&mut room, "u1", "바다", 0, 500), Ok(true));
        assert_eq!(room.phase, PHASE_PLAYING);
        assert!(room.votes.is_empty());
        assert!(room.result.is_none());
        assert_eq!(room.word.as_deref(), Some("바다"));
    }

    #[test]
    fn observer_joins_mid_game_then_plays_next_round() {
        let mut room = playing_room(3);
        join_room(&mut room, "late", 250);
        let view = build_view(&room, "late");
        assert!(!view.is_player);
        assert!(!view.can_start);
        assert!(view.word.is_none() && view.your_role.is_none());
        let ids: Vec<String> = room.participants.iter().filter(|p| p.in_round).map(|p| p.user_id.clone()).collect();
        for (i, id) in ids.iter().enumerate() {
            select_vote(&mut room, id, &ids[(i + 1) % 3], 300).unwrap();
            confirm_vote(&mut room, id, 310).unwrap();
        }
        assert_eq!(room.phase, PHASE_ENDED);
        assert!(build_view(&room, "late").can_start);
        start_game(&mut room, "late", "기차", 0, 600).unwrap();
        assert!(room.participants.iter().all(|p| p.in_round));
        assert_eq!(room.participants.len(), 4);
    }

    #[test]
    fn player_leaving_mid_game_resets_to_waiting() {
        let mut room = playing_room(3);
        join_room(&mut room, "late", 250);
        select_vote(&mut room, "u0", "u1", 300).unwrap();
        assert_eq!(leave_room(&mut room, "u2", 400), LeaveOutcome::Reset);
        assert_eq!(room.phase, PHASE_WAITING);
        assert!(room.votes.is_empty() && room.word.is_none() && room.liar_user_id.is_none());
        assert!(room.participants.iter().all(|p| !p.in_round));
        assert_eq!(room.participants.len(), 3);
    }

    #[test]
    fn observer_leaving_mid_game_keeps_round() {
        let mut room = playing_room(3);
        join_room(&mut room, "late", 250);
        assert_eq!(leave_room(&mut room, "late", 300), LeaveOutcome::Removed);
        assert_eq!(room.phase, PHASE_PLAYING);
    }

    #[test]
    fn last_leaver_empties_room_and_unknown_leaver_is_ignored() {
        let mut room = create_room("u0", 100);
        assert_eq!(leave_room(&mut room, "ghost", 200), LeaveOutcome::NotMember);
        assert_eq!(leave_room(&mut room, "u0", 300), LeaveOutcome::Empty);
    }

    #[test]
    fn leaving_after_end_drops_their_votes_but_keeps_result() {
        let mut room = playing_room(3);
        let ids: Vec<String> = room.participants.iter().map(|p| p.user_id.clone()).collect();
        for (i, id) in ids.iter().enumerate() {
            select_vote(&mut room, id, &ids[(i + 1) % 3], 300).unwrap();
            confirm_vote(&mut room, id, 310).unwrap();
        }
        assert_eq!(leave_room(&mut room, "u0", 400), LeaveOutcome::Removed);
        assert_eq!(room.phase, PHASE_ENDED);
        assert!(room.result.is_some());
    }

    #[test]
    fn view_hides_word_from_liar_and_reveals_after_end() {
        let room = playing_room(3);
        let liar = room.liar_user_id.clone().unwrap();
        let citizen = room.participants.iter().map(|p| p.user_id.clone()).find(|u| *u != liar).unwrap();
        let liar_view = build_view(&room, &liar);
        assert_eq!(liar_view.your_role.as_deref(), Some("liar"));
        assert!(liar_view.word.is_none());
        let citizen_view = build_view(&room, &citizen);
        assert_eq!(citizen_view.word.as_deref(), Some("사과"));
        assert!(citizen_view.liar_user_id.is_none());
    }

    #[test]
    fn can_send_message_only_for_players_after_start() {
        let mut room = room_with(3);
        assert!(!can_send_message(&room, "u0"));
        start_game(&mut room, "u0", "사과", 0, 200).unwrap();
        join_room(&mut room, "late", 250);
        assert!(can_send_message(&room, "u1"));
        assert!(!can_send_message(&room, "late"));
    }

    #[test]
    fn updated_at_strictly_increases_even_with_same_clock() {
        let mut room = room_with(3);
        let a = room.updated_at;
        join_room(&mut room, "x", 0);
        assert!(room.updated_at > a);
        let b = room.updated_at;
        join_room(&mut room, "y", 0);
        assert!(room.updated_at > b);
    }

    #[test]
    fn db_json_round_trip() {
        let room = playing_room(3);
        let mut body = room_insert_body(&room);
        body["id"] = json!(ROOM_ID);
        let parsed = parse_room(&body);
        assert_eq!(parsed, room);
    }
}
