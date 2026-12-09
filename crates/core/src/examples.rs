//! A full example workspace: one project run end to end (capture, plan, do, review), with an
//! inline project database (table and board), a content calendar database (calendar view),
//! meeting notes, a weekly review template and dated tasks. Dates are relative to today, so
//! Tasks and the Calendar always have something to show.

use std::collections::BTreeMap;

use serde_json::{Value, json};
use time::Duration;

use crate::change::{Change, apply, default_schema};
use crate::error::Result;
use crate::model::{PageKind, PagePatch, PropDef, PropKind, SelectOption};
use crate::vault::Vault;

fn day(offset: i64) -> String {
    let today = time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc()).date();
    (today + Duration::days(offset)).to_string()
}

fn opt(n: &str, c: &str) -> SelectOption {
    SelectOption { name: n.into(), color: c.into() }
}

/// One page of the example (the seed lists many fields per page).
#[allow(clippy::too_many_arguments)]
fn page(v: &Vault, parent: Option<&str>, kind: PageKind, title: &str, icon: &str, body: &str, props: BTreeMap<String, Value>, schema: Vec<PropDef>) -> Result<String> {
    let r = apply(v, Change::CreatePage { parent: parent.map(String::from), kind, title: title.into(), icon: Some(icon.into()), body: body.into(), props, schema })?;
    Ok(r["id"].as_str().unwrap_or_default().to_string())
}

fn props(pairs: &[(&str, Value)]) -> BTreeMap<String, Value> {
    pairs.iter().map(|(k, v)| ((*k).to_string(), v.clone())).collect()
}

/// Title, status, priority, due in days, tags, owner, effort, body.
type Row<'a> = (&'a str, &'a str, &'a str, i64, &'a [&'a str], &'a str, f64, String);

/// Add the example under a new top-level page. Returns that page's id.
pub fn seed(v: &Vault) -> Result<String> {
    let hub = page(v, None, PageKind::Page, "Example: Launch a product", "rocket:signal", "", BTreeMap::new(), vec![])?;

    // The project database, shown inline on the hub page.
    let mut schema = default_schema();
    schema.push(PropDef { id: "owner".into(), name: "Owner".into(), kind: PropKind::Person, options: vec![] });
    schema.push(PropDef { id: "effort".into(), name: "Effort (days)".into(), kind: PropKind::Number, options: vec![] });
    if let Some(tags) = schema.iter_mut().find(|c| c.id == "tags") {
        tags.options = vec![opt("web", "blue"), opt("marketing", "pink"), opt("research", "purple"), opt("ops", "teal")];
    }
    let db = page(v, Some(&hub), PageKind::Database, "Launch plan", "kanban:blue", "", BTreeMap::new(), schema)?;
    apply(v, Change::UpdatePage { id: db.clone(), patch: PagePatch { view: Some(json!({ "layout": "table" })), ..Default::default() } })?;
    let rows: [Row; 6] = [
        (
            "Website refresh",
            "In progress",
            "High",
            5,
            &["web"],
            "Ana",
            5.0,
            format!("## Scope\nNew landing page, pricing and docs links.\n\n- [x] Wireframes @{}\n- [ ] Final copy @{} !high\n- [ ] Ship to production @{} #web", day(-6), day(2), day(5)),
        ),
        ("Pricing page", "Blocked", "High", 3, &["web"], "Sam", 2.0, "Waiting for the final price list from finance.\n\n- [ ] Get prices from finance !high".into()),
        ("Press kit", "Not started", "Medium", 9, &["marketing"], "Lee", 3.0, format!("- [ ] Logo pack\n- [ ] Product photos @{} #marketing\n- [ ] One-page fact sheet", day(7))),
        ("Beta feedback survey", "Done", "Low", -4, &["research"], "Ana", 2.0, "Results: 42 answers, top request is CSV export.".into()),
        ("Support playbook", "Not started", "Low", 12, &["ops"], "Sam", 1.0, String::new()),
        (
            "Launch day",
            "Not started",
            "High",
            14,
            &["marketing", "web"],
            "Ana",
            1.0,
            format!(
                "{{% callout type=\"warning\" title=\"Go/no-go\" %}}\nCheck the dashboard at 9:00 before posting anything.\n{{% /callout %}}\n\n- [ ] Post the announcement @{} !high\n- [ ] Email the beta list @{}",
                day(14),
                day(14)
            ),
        ),
    ];
    let mut row_ids = Vec::new();
    for (title, status, prio, due, tags, owner, effort, body) in rows {
        let p = props(&[("status", json!(status)), ("priority", json!(prio)), ("due", json!(day(due))), ("tags", json!(tags)), ("owner", json!(owner)), ("effort", json!(effort))]);
        row_ids.push(page(v, Some(&db), PageKind::Page, title, "file-text", &body, p, vec![])?);
    }

    // A second database shown as a calendar.
    let cal_schema = vec![
        PropDef { id: "publish".into(), name: "Publish on".into(), kind: PropKind::Date, options: vec![] },
        PropDef { id: "channel".into(), name: "Channel".into(), kind: PropKind::Select, options: vec![opt("Blog", "blue"), opt("Newsletter", "green"), opt("Social", "pink")] },
        PropDef {
            id: "status".into(),
            name: "Status".into(),
            kind: PropKind::Status,
            options: vec![opt("Idea", "gray"), opt("Drafting", "amber"), opt("Scheduled", "blue"), opt("Published", "green")],
        },
    ];
    let cal = page(v, Some(&hub), PageKind::Database, "Content calendar", "calendar:pink", "", BTreeMap::new(), cal_schema)?;
    apply(v, Change::UpdatePage { id: cal.clone(), patch: PagePatch { view: Some(json!({ "layout": "calendar" })), ..Default::default() } })?;
    for (title, d, ch, st) in [
        ("Teaser post", -2, "Social", "Published"),
        ("Why we built it", 3, "Blog", "Drafting"),
        ("Launch newsletter", 14, "Newsletter", "Scheduled"),
        ("Customer story", 20, "Blog", "Idea"),
        ("Launch thread", 14, "Social", "Scheduled"),
    ] {
        page(v, Some(&cal), PageKind::Page, title, "pen-line", "", props(&[("publish", json!(day(d))), ("channel", json!(ch)), ("status", json!(st))]), vec![])?;
    }

    let review = page(
        v,
        Some(&hub),
        PageKind::Page,
        "Weekly review",
        "check-square:green",
        &format!(
            "Copy this page each Friday (page menu → Duplicate).\n\n## Wins\n- \n\n## What slipped and why\n- \n\n## Next week\n- [ ] Move overdue tasks to a new date in **Calendar**\n- [ ] Update the status of every row in [[page:{db}|Launch plan]]\n- [ ] Plan the three most important tasks @{}",
            day(4)
        ),
        BTreeMap::new(),
        vec![],
    )?;

    let meeting = page(
        v,
        Some(&hub),
        PageKind::Page,
        &format!("Kickoff meeting {}", day(-7)),
        "users:purple",
        &format!(
            "**Attendees:** Ana, Sam, Lee\n\n## Decisions\n- Launch on {} (see [[page:{}|Launch day]])\n- Pricing stays as in the beta\n\n## Action items\n- [x] Send the beta survey @{} #research\n- [ ] Sam: get prices from finance @{} !high\n- [ ] Lee: brief the photographer @{} #marketing",
            day(14),
            row_ids[5],
            day(-6),
            day(-1),
            day(1)
        ),
        BTreeMap::new(),
        vec![],
    )?;

    let body = format!(
        "This example runs one project from start to finish. Look around, change anything, and delete it when you are done (page menu → Move to trash).\n\n\
         1. **Capture** ideas and to-dos anywhere as checklist items, like the [[page:{meeting}|kickoff notes]].\n\
         2. **Plan** the work in the database below: status, priority, owner, dates. Switch it to **Board** and drag cards.\n\
         3. **Do** it from **Tasks** and the **Calendar** in the sidebar, where every dated task and row shows up.\n\
         4. **Review** each week with the [[page:{review}|Weekly review]] template.\n\n\
         {{% database id=\"{db}\" /%}}\n\n\
         ## This week\n- [ ] Draft the launch announcement @{} !high #marketing\n- [ ] Book the photographer @{} #marketing\n- [x] Pick the launch date @{}\n\n\
         ## Publishing\n{{% database id=\"{cal}\" /%}}\n\n\
         {{% callout type=\"tip\" title=\"Try it\" %}}\nType `/` on an empty line and pick **Database** to add a table like the ones above to any page.\n{{% /callout %}}",
        day(2),
        day(4),
        day(-3)
    );
    apply(v, Change::UpdatePage { id: hub.clone(), patch: PagePatch { body: Some(body), ..Default::default() } })?;
    Ok(hub)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query;
    use crate::vault::test_vault;

    #[test]
    fn seeds_a_connected_workspace() {
        let (_d, v) = test_vault();
        let hub = seed(&v).unwrap();
        let st = v.state().unwrap();
        let body = &st.pages[&hub].body;
        // Every inline database and page link points at a real page.
        for part in body.split("id=\"").skip(1).chain(body.split("[[page:").skip(1)) {
            let id: String = part.chars().take_while(char::is_ascii_alphanumeric).collect();
            assert!(st.pages.contains_key(&id), "{id}");
        }
        let tasks = query::all_tasks(&st);
        assert!(tasks.len() >= 15, "{}", tasks.len());
        assert!(tasks.iter().any(|t| t.line.is_none()), "database rows count as tasks");
        assert_eq!(query::tree(&st).len(), 5, "hub, two databases, review, meeting");
    }
}
