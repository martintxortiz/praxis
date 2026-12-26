//! What devices send, checked completely while it is read. The rest of the API never sees a value that is not valid.

use std::{borrow::Borrow, collections::HashMap, fmt, sync::Arc};

use chrono::{DateTime, Utc};
use serde::{
    Deserialize, Deserializer, Serialize, Serializer,
    de::{Error, Visitor},
};
use uuid::Uuid;

use crate::rules::{DataType, Level, MAX_EVENT_TEXT_LENGTH, MAX_KEY_LENGTH, MAX_SYSTEM_LENGTH, MAX_TEXT_LENGTH, MAX_UNIT_LENGTH};

/// The name of a channel or a command. Copying it does not copy the text.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
pub struct ChannelKey(Arc<str>);

impl ChannelKey {
    pub fn parse(text: &str) -> Option<Self> {
        let is_valid = (1..=MAX_KEY_LENGTH).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_');
        is_valid.then(|| Self(text.into()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl Borrow<str> for ChannelKey {
    fn borrow(&self) -> &str {
        &self.0
    }
}

impl Borrow<str> for &ChannelKey {
    fn borrow(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for ChannelKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for ChannelKey {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct KeyVisitor;
        impl Visitor<'_> for KeyVisitor {
            type Value = ChannelKey;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(formatter, "a name of 1 to {MAX_KEY_LENGTH} letters, numbers and underscores")
            }

            fn visit_str<E: Error>(self, text: &str) -> Result<ChannelKey, E> {
                ChannelKey::parse(text).ok_or_else(|| E::invalid_value(serde::de::Unexpected::Str(text), &self))
            }
        }
        deserializer.deserialize_str(KeyVisitor)
    }
}

/// The 10 digits that a device connects with. The database stores them as text.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
pub struct DeviceId(u64);

impl DeviceId {
    pub fn parse(text: &str) -> Option<Self> {
        let is_valid = text.len() == 10 && !text.starts_with('0') && text.bytes().all(|byte| byte.is_ascii_digit());
        if is_valid { text.parse().ok().map(Self) } else { None }
    }

    /// JavaScript can count 10 digits exactly. IDs that start with a 1 are never given out, because the simulators use them.
    pub fn random() -> Self {
        Self(rand::random_range(2_000_000_000..=9_999_999_999))
    }
}

impl fmt::Display for DeviceId {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(formatter)
    }
}

impl<'de> Deserialize<'de> for DeviceId {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        Self::parse(&text).ok_or_else(|| D::Error::custom(format!("{text:?} is not a device ID, which has 10 digits")))
    }
}

/// What a channel had at one moment.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    /// The device had no valid reading.
    Missing,
    Bool(bool),
    /// Always finite, because JSON has no other numbers.
    Number(f64),
    Text(Arc<str>),
}

impl Value {
    /// For comparing and storing. Bools are 1 and 0.
    pub fn number(&self) -> Option<f64> {
        match self {
            Self::Bool(value) => Some(f64::from(u8::from(*value))),
            Self::Number(value) => Some(*value),
            Self::Missing | Self::Text(_) => None,
        }
    }

    /// The type to assume for a channel that nobody defined.
    pub fn guess_type(&self) -> Option<DataType> {
        match self {
            Self::Missing => None,
            Self::Bool(_) => Some(DataType::Bool),
            Self::Number(_) => Some(DataType::Float),
            Self::Text(_) => Some(DataType::Str),
        }
    }

    /// Whether a channel of this type can have this value. Integers are exact below 2^53.
    pub fn fits(&self, data_type: DataType) -> bool {
        match self {
            Self::Missing => true,
            Self::Bool(_) => data_type == DataType::Bool,
            Self::Number(value) => match data_type {
                DataType::Float => true,
                DataType::Int => value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0,
                DataType::Bool | DataType::Str => false,
            },
            Self::Text(_) => data_type == DataType::Str,
        }
    }
}

impl fmt::Display for Value {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing => formatter.write_str("null"),
            Self::Bool(value) => value.fmt(formatter),
            Self::Number(value) => value.fmt(formatter),
            Self::Text(value) => value.fmt(formatter),
        }
    }
}

impl Serialize for Value {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Missing => serializer.serialize_unit(),
            Self::Bool(value) => serializer.serialize_bool(*value),
            Self::Number(value) => serializer.serialize_f64(*value),
            Self::Text(value) => serializer.serialize_str(value),
        }
    }
}

impl<'de> Deserialize<'de> for Value {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct ValueVisitor;
        impl Visitor<'_> for ValueVisitor {
            type Value = Value;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a number, a bool, a text or null")
            }

            fn visit_unit<E>(self) -> Result<Value, E> {
                Ok(Value::Missing)
            }

            fn visit_bool<E>(self, value: bool) -> Result<Value, E> {
                Ok(Value::Bool(value))
            }

            fn visit_i64<E>(self, value: i64) -> Result<Value, E> {
                Ok(Value::Number(value as f64))
            }

            fn visit_u64<E>(self, value: u64) -> Result<Value, E> {
                Ok(Value::Number(value as f64))
            }

            fn visit_f64<E>(self, value: f64) -> Result<Value, E> {
                Ok(Value::Number(value))
            }

            fn visit_str<E: Error>(self, value: &str) -> Result<Value, E> {
                check_text(value, 0, MAX_TEXT_LENGTH).map_err(E::custom)?;
                Ok(Value::Text(value.into()))
            }
        }
        deserializer.deserialize_any(ValueVisitor)
    }
}

/// PostgreSQL cannot store a NUL character.
pub fn check_text(text: &str, min: usize, max: usize) -> Result<(), String> {
    // A character has at least one byte, so short texts do not need to be counted.
    let has_length = text.len() >= min && (text.len() <= max || text.chars().count() <= max);
    if has_length && !text.contains('\0') { Ok(()) } else { Err(format!("a text here has {min} to {max} characters, and no NUL")) }
}

/// For a field with a text that has a limited length.
pub fn text<'de, const MIN: usize, const MAX: usize, D: Deserializer<'de>>(deserializer: D) -> Result<String, D::Error> {
    let text = String::deserialize(deserializer)?;
    check_text(&text, MIN, MAX).map_err(D::Error::custom)?;
    Ok(text)
}

/// Makes a bool channel an event, which lasts for as long as the channel is true. Stored as `event` in the content of the channel.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct EventDefinition {
    /// Its tab on screen. Several devices can share one.
    #[serde(deserialize_with = "text::<1, MAX_SYSTEM_LENGTH, _>")]
    pub system: String,
    pub level: Level,
    #[serde(deserialize_with = "text::<1, MAX_EVENT_TEXT_LENGTH, _>")]
    pub text: String,
}

#[derive(Debug, Deserialize)]
pub struct ChannelDefinition {
    #[serde(default, deserialize_with = "text::<0, MAX_UNIT_LENGTH, _>")]
    pub unit: String,
    /// Older devices do not send it.
    #[serde(rename = "type")]
    pub data_type: Option<DataType>,
    pub event: Option<EventDefinition>,
}

/// What a device measured at one moment.
#[derive(Debug)]
pub struct Frame {
    /// Goes up by one for each frame, and is sent back once the frame is stored.
    pub seq: i64,
    /// Unix nanoseconds, by the clock of the device.
    pub time: i64,
    pub values: HashMap<ChannelKey, Value>,
    /// What the device defined since its last frame.
    pub channels: HashMap<ChannelKey, ChannelDefinition>,
}

/// Every command that a device has, sent when it connects.
pub type Commands = HashMap<ChannelKey, DataType>;

#[derive(Debug, Deserialize)]
pub struct CommandResult {
    pub id: String,
    pub ok: bool,
    pub error: Option<String>,
}

impl CommandResult {
    /// Nothing for an ID that the API did not give out.
    pub fn command(&self) -> Option<Uuid> {
        Uuid::parse_str(&self.id).ok()
    }
}

#[derive(Debug)]
pub enum Message {
    Frame(Frame),
    Commands(Commands),
    Result(CommandResult),
}

impl Message {
    pub fn parse(json: &str) -> Result<Self, String> {
        #[derive(Deserialize)]
        struct Fields {
            seq: Option<i64>,
            time: Option<i64>,
            values: Option<HashMap<ChannelKey, Value>>,
            #[serde(default)]
            channels: HashMap<ChannelKey, ChannelDefinition>,
            commands: Option<HashMap<ChannelKey, CommandDefinition>>,
            result: Option<CommandResult>,
        }
        #[derive(Deserialize)]
        struct CommandDefinition {
            #[serde(rename = "type")]
            data_type: DataType,
        }

        let fields: Fields = serde_json::from_str(json).map_err(|error| error.to_string())?;
        if let (Some(seq), Some(time), Some(values)) = (fields.seq, fields.time, fields.values) {
            if seq < 0 || time < 0 {
                return Err("seq and time cannot be negative".into());
            }
            for (key, definition) in &fields.channels {
                if definition.event.is_some() && definition.data_type != Some(DataType::Bool) {
                    return Err(format!("{key}: only a bool channel can be an event"));
                }
            }
            return Ok(Self::Frame(Frame { seq, time, values, channels: fields.channels }));
        }
        if let Some(commands) = fields.commands {
            return Ok(Self::Commands(commands.into_iter().map(|(key, definition)| (key, definition.data_type)).collect()));
        }
        fields.result.map(Self::Result).ok_or_else(|| "a frame needs seq, time and values".into())
    }
}

/// The time of a frame as it is stored, which is in whole microseconds.
pub fn sample_time(nanoseconds: i64) -> DateTime<Utc> {
    DateTime::from_timestamp_nanos(nanoseconds / 1000 * 1000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_stay_exactly_as_they_were_measured() {
        for text in ["0.1", "5e-324", "1.7976931348623157e308", "0.30000000000000004", "-182.96"] {
            assert_eq!(serde_json::from_str::<Value>(text).unwrap(), Value::Number(text.parse().unwrap()), "{text}");
        }
    }

    #[test]
    fn integers_have_to_be_exact() {
        for (value, fits) in [(1.0, true), (1.5, false), (9_007_199_254_740_991.0, true), (-9_007_199_254_740_992.0, false)] {
            assert_eq!(Value::Number(value).fits(DataType::Int), fits, "{value}");
        }
    }

    #[test]
    fn names_and_texts_have_limits() {
        for (key, is_valid) in [("a_1", true), ("", false), ("a b", false), ("a\n", false), ("é", false), (&"x".repeat(129), false)] {
            assert_eq!(ChannelKey::parse(key).is_some(), is_valid, "{key:?}");
        }
        for (id, is_valid) in [("1000000001", true), ("0000000001", false), ("123", false), ("+100000001", false)] {
            assert_eq!(DeviceId::parse(id).is_some(), is_valid, "{id:?}");
        }
        // Counted in characters, and not in bytes.
        assert!(check_text(&"é".repeat(32), 1, 32).is_ok());
        assert!(check_text(&"é".repeat(33), 1, 32).is_err());
    }
}
