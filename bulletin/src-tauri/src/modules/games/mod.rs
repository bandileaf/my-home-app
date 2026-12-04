pub mod liar;

use crate::core::db::DbClient;

pub async fn is_chat_blocked(db: &DbClient, user_id: &str) -> bool {
    liar::is_muted(db, user_id).await
}
