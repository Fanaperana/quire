//! What a vault holds: pages (a page can be a database, whose child pages are its rows) and
//! attachments. Each object is stored as one encrypted file (`store.rs`).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PageKind {
    #[default]
    Page,
    Database,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PropKind {
    Text,
    Number,
    Select,
    MultiSelect,
    Status,
    Date,
    Checkbox,
    Person,
    Url,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct SelectOption {
    pub name: String,
    /// A palette hue name (gray, blue, green, amber, red, purple, pink, teal, signal).
    pub color: String,
}

/// A database column.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct PropDef {
    pub id: String,
    pub name: String,
    pub kind: PropKind,
    #[serde(default)]
    pub options: Vec<SelectOption>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Page {
    pub id: String,
    pub parent: Option<String>,
    #[serde(default)]
    pub kind: PageKind,
    pub title: String,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub body: String,
    /// Row values when the parent is a database, keyed by `PropDef::id`.
    #[serde(default)]
    pub props: BTreeMap<String, Value>,
    /// Columns, when this page is a database.
    #[serde(default)]
    pub schema: Vec<PropDef>,
    /// Database view settings (layout, group-by, sort), owned by the UI.
    #[serde(default)]
    pub view: Value,
    #[serde(default)]
    pub order: f64,
    #[serde(default)]
    pub favorite: bool,
    /// Page tags, normalised (`tags::normalize`), in the order they were added.
    #[serde(default)]
    pub tags: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
    /// When the content (title, icon, text, properties, columns, tags) last changed; `None` on
    /// pages saved before this field, where `updated_at` stands in. Version history uses it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_at: Option<String>,
    #[serde(default)]
    pub deleted_at: Option<String>,
    /// Deleted for good: a tombstone with no content, kept so the deletion syncs.
    #[serde(default)]
    pub purged: bool,
    /// Bumped on every change; with `updated_at` and `device` it orders concurrent edits.
    #[serde(default)]
    pub rev: u64,
    #[serde(default)]
    pub device: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Asset {
    pub id: String,
    pub name: String,
    pub mime: String,
    pub size: u64,
    /// Name of the encrypted blob that holds the bytes.
    pub blob: String,
    pub page: Option<String>,
    /// Tags, normalised like a page's (`tags::normalize`), in the order they were added.
    /// Added in record format 2 (`migrate::SCHEMA`): an older app must not drop them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    pub created_at: String,
    /// The text inside the file (a PDF's text layer), for search. `Some("")` = read, no text.
    /// Kept in the encrypted object, like a page's text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// When the current bytes were set (`None` = when the file was added).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_at: Option<String>,
    /// Earlier contents of the file, newest first (an edited PDF keeps what it replaced).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub versions: Vec<AssetVersion>,
    /// When the attachment was moved to the trash (`None` = not in the trash).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<String>,
    #[serde(default)]
    pub purged: bool,
    #[serde(default)]
    pub rev: u64,
    #[serde(default)]
    pub device: String,
}

/// One earlier content of an attachment.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct AssetVersion {
    /// Name of the encrypted blob that holds these bytes.
    pub blob: String,
    pub size: u64,
    /// When this content was set.
    pub at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Object {
    Page(Page),
    Asset(Asset),
}

impl Object {
    pub fn id(&self) -> &str {
        match self {
            Object::Page(p) => &p.id,
            Object::Asset(a) => &a.id,
        }
    }

    /// Ordering key for concurrent versions of one object: the greater one wins.
    pub fn version(&self) -> (u64, &str, &str) {
        match self {
            Object::Page(p) => (p.rev, p.updated_at.as_str(), p.device.as_str()),
            Object::Asset(a) => (a.rev, a.created_at.as_str(), a.device.as_str()),
        }
    }
}

/// Fields a page update may change. `None` leaves a field as it is.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct PagePatch {
    pub title: Option<String>,
    /// `Some(None)` removes the icon.
    #[serde(default, with = "double_option")]
    pub icon: Option<Option<String>>,
    pub body: Option<String>,
    /// Merged into the page's props; a `null` value removes the key.
    pub props: Option<BTreeMap<String, Value>>,
    pub schema: Option<Vec<PropDef>>,
    pub view: Option<Value>,
    pub favorite: Option<bool>,
    /// Replaces the page's tags (normalised; empty and duplicate tags dropped).
    pub tags: Option<Vec<String>>,
}

mod double_option {
    use serde::{Deserialize, Deserializer, Serialize, Serializer};
    pub fn serialize<S: Serializer>(v: &Option<Option<String>>, s: S) -> Result<S::Ok, S::Error> {
        match v {
            None => s.serialize_none(),
            Some(inner) => inner.serialize(s),
        }
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
        Option::<String>::deserialize(d).map(Some)
    }
}
