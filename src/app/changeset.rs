//! A changeset is a view of ordinary resources, tasks and their typed references.
//! The plan groups work without adding a synthetic task to the claim queue.
use super::*;
use crate::knowledge::{
    self,
    model::{DecisionScope, DecisionStatus, ResourceKind, ResourceMeta, ResourceStatus},
};
use serde::Serialize;

fn dependencies(count: usize, edges: &[String]) -> Result<Vec<BTreeSet<usize>>> {
    let mut result = vec![BTreeSet::new(); count];
    for edge in edges {
        let invalid = || {
            AppError::input(format!(
                "Invalid --after {edge}. Use STEP:EARLIER_STEP, numbered from 1"
            ))
        };
        let (step, prerequisite) = edge.split_once(':').ok_or_else(invalid)?;
        let step = step.parse::<usize>().map_err(|_| invalid())?;
        let prerequisite = prerequisite.parse::<usize>().map_err(|_| invalid())?;
        if prerequisite == 0 || step > count || prerequisite >= step {
            return Err(invalid());
        }
        result[step - 1].insert(prerequisite - 1);
    }
    Ok(result)
}

/// Called under the resource creation lock. Only backward edges are allowed by
/// the batch syntax, so no task in a new plan can introduce a cycle.
pub(crate) fn plan_tasks(
    project: &Project,
    actor: &User,
    meta: &mut Meta,
    plan: &str,
    args: &CreateChangesetArgs,
) -> Result<Vec<Task>> {
    validate_project_config(&project.config)?;
    let task_type = project.config.default_type();
    ensure_task_type(&project.config, &task_type)?;
    let existing = storage::read_tasks(project)?;
    validate_task_allocator(meta, &existing)?;
    let mut decisions = BTreeMap::new();
    if let Some(id) = &args.story {
        let parent = story(project, &existing, id)?;
        check_revision(parent, args.if_revision)?;
        for link in &parent.context_refs {
            if link.kind == ContextReferenceKind::Decision {
                decisions.insert(link.id.clone(), link.clone());
            }
        }
        if project
            .config
            .workflow
            .states
            .get(&parent.state)
            .is_some_and(|s| s.terminal)
        {
            return Err(AppError::input(format!(
                "Reopen story {id} before starting a changeset"
            )));
        }
        let relation = relation_type(project, "subtask_of")?;
        check_relation_task_types(
            "subtask_of",
            relation,
            &task_type,
            &parent.task_type,
            "(new)",
            id,
        )?;
    }
    for value in &args.decisions {
        let id = knowledge::canonical_id(project, value, 'D')?;
        decisions.entry(id.clone()).or_insert(ContextReference {
            kind: ContextReferenceKind::Decision,
            role: ContextReferenceRole::ConstrainedBy,
            id,
        });
    }
    let mut inherited = decisions.into_values().collect::<Vec<_>>();
    knowledge::commands::validate_context_references(project, &mut inherited)?;
    if !args.expectations.is_empty()
        && (args.expectations.len() != args.steps.len()
            || args.expectations.iter().any(|text| text.trim().is_empty()))
    {
        return Err(AppError::input(
            "Supply one nonempty --expect for each --step or omit all expectations",
        ));
    }
    if !args.guides.is_empty()
        && (args.guides.len() != args.steps.len()
            || args.guides.iter().any(|text| text.trim().is_empty()))
    {
        return Err(AppError::input(
            "Supply one nonempty --guide for each --step or omit all guides",
        ));
    }
    let edges = dependencies(args.steps.len(), &args.after)?;
    let mut tasks: Vec<Task> = Vec::with_capacity(args.steps.len());
    for (header, after) in args.steps.iter().zip(edges) {
        if header.trim().is_empty() {
            return Err(AppError::input("Step titles cannot be empty"));
        }
        let id = allocate_task_id(project, meta)?;
        let mut task = new_task(project, actor, id, header.clone(), task_type.clone());
        if let Some(guide) = args.guides.get(tasks.len()) {
            task.description = guide.trim().to_owned();
        }
        if let Some(expectation) = args.expectations.get(tasks.len()) {
            task.tags.push("plan-check".into());
            task.acceptance_criteria.push(AcceptanceCriterion {
                id: "AC-1".into(),
                text: expectation.trim().to_owned(),
                completed: false,
                completed_at: None,
                completed_by: None,
            });
        }
        task.context_refs.clone_from(&inherited);
        task.context_refs.push(ContextReference {
            kind: ContextReferenceKind::Resource,
            role: ContextReferenceRole::Implements,
            id: plan.to_owned(),
        });
        if let Some(parent) = &args.story {
            task.relations.push(Relation {
                kind: "subtask_of".into(),
                target: parent.clone(),
            });
        }
        task.dependencies = after.iter().map(|&i| tasks[i].id.clone()).collect();
        task.normalize();
        tasks.push(task);
    }
    Ok(tasks)
}

fn story<'a>(project: &Project, tasks: &'a [Task], id: &str) -> Result<&'a Task> {
    ensure_task_id(project, id)?;
    let parent = tasks
        .iter()
        .find(|t| t.id == id)
        .ok_or_else(|| task_not_found(id))?;
    if parent.task_type != "story" {
        return Err(AppError::input(format!("{id} is not a user story")));
    }
    Ok(parent)
}

fn tagged(resource: &ResourceMeta, tag: &str) -> bool {
    resource.tags.iter().any(|t| t == tag)
}

fn is_fact(resource: &ResourceMeta) -> bool {
    resource.kind == ResourceKind::Reference && tagged(resource, "fact")
}

#[derive(Serialize)]
struct Summary<'a> {
    id: &'a str,
    title: &'a str,
    status: ResourceStatus,
    created_at: &'a str,
    total: usize,
    done: usize,
    active: usize,
    closed: usize,
    facts: usize,
    stories: BTreeSet<String>,
}

fn summary<'a>(
    resource: &'a ResourceMeta,
    tasks: &[&Task],
    facts: usize,
    workflow: &Workflow,
    stories: &HashSet<&str>,
) -> Summary<'a> {
    let mut row = Summary {
        id: &resource.id,
        title: &resource.title,
        status: resource.status,
        created_at: &resource.created_at,
        total: tasks.len(),
        done: 0,
        active: 0,
        closed: 0,
        facts,
        stories: tasks
            .iter()
            .flat_map(|t| &t.relations)
            .filter(|r| r.kind == "subtask_of" && stories.contains(r.target.as_str()))
            .map(|r| r.target.clone())
            .collect(),
    };
    for task in tasks {
        match workflow.states.get(&task.state) {
            Some(s) if s.terminal && s.dependency_satisfied => row.done += 1,
            Some(s) if s.terminal => row.closed += 1,
            _ if task.state == workflow.claim_state => row.active += 1,
            _ => {}
        }
    }
    row
}

fn step(task: &Task, tasks: &HashMap<String, Task>, config: &ProjectConfig) -> Value {
    let progress = task
        .context
        .iter()
        .rev()
        .find(|c| c.kind == ContextKind::Progress);
    json!({
        "id": task.id, "header": task.header, "state": task.state, "revision": task.revision,
        "guide": if task.task_type != "story" && !task.description.is_empty() {
            Some(&task.description)
        } else {
            None
        },
        "expectation": if task.task_type != "story" && task.tags.iter().any(|tag| tag == "plan-check")
             && task.acceptance_criteria.len() == 1 && task.acceptance_criteria[0].id == "AC-1" {
            Some(&task.acceptance_criteria[0].text)
        } else {
            None
        },
        "assignee": task.assignee, "updated_at": task.updated_at,
        "dependencies": task.dependencies,
        "blocked_by": unresolved_dependencies(task, tasks, config),
        "remaining": task.acceptance_criteria.iter().filter(|c| !c.completed).count(),
        "progress": progress.map(|c| &c.message),
    })
}

pub(super) fn execute(cli: &Cli, command: &ChangesetCommand) -> Result<Value> {
    let target = match command {
        ChangesetCommand::Create(args) => return knowledge::commands::create_changeset(cli, args),
        ChangesetCommand::Show { id } => Some(id.as_str()),
        ChangesetCommand::List { story, .. } => story.as_deref(),
        _ => None,
    };
    let (_lock, project) = lock_and_recover(project_for(cli, target)?)?;
    let resources = knowledge::read_resources(&project)?;
    // The catalog is in numeric ID order. Keep history stable when two
    // resources have identical timestamps or the wall clock changes.
    let catalog = || resources.iter().rev().map(|doc| &doc.metadata);
    let facts = || catalog().filter(|r| is_fact(r) && r.status == ResourceStatus::Active);
    if let ChangesetCommand::Facts { query, page } = command {
        let terms = query.as_deref().unwrap_or("").to_lowercase();
        return to_value(
            facts()
                .filter(|r| {
                    let title = r.title.to_lowercase();
                    terms.split_whitespace().all(|term| title.contains(term))
                })
                .skip(page.offset)
                .take(page.limit)
                .collect::<Vec<_>>(),
        );
    }
    let changesets =
        || catalog().filter(|r| r.kind == ResourceKind::Plan && tagged(r, "changeset"));
    let tasks = storage::read_tasks(&project)?;
    let mut groups: HashMap<&str, Vec<&Task>> = HashMap::new();
    for task in &tasks {
        for link in &task.context_refs {
            if link.kind == ContextReferenceKind::Resource
                && link.role == ContextReferenceRole::Implements
            {
                groups.entry(&link.id).or_default().push(task);
            }
        }
    }
    let workflow = &project.config.workflow;
    let stories = tasks
        .iter()
        .filter(|t| t.task_type == "story")
        .map(|t| t.id.as_str())
        .collect::<HashSet<_>>();
    if let ChangesetCommand::List {
        story: parent,
        page,
    } = command
    {
        if let Some(id) = parent {
            story(&project, &tasks, id)?;
        }
        let mut counts = HashMap::new();
        for tag in facts().flat_map(|r| &r.tags) {
            if let Some(id) = tag.strip_prefix("cs-") {
                *counts.entry(id.to_ascii_uppercase()).or_insert(0) += 1;
            }
        }
        return to_value(
            changesets()
                .map(|r| {
                    let items = groups
                        .get(r.id.as_str())
                        .map(Vec::as_slice)
                        .unwrap_or_default();
                    summary(
                        r,
                        items,
                        counts.get(&r.id).copied().unwrap_or(0),
                        workflow,
                        &stories,
                    )
                })
                .filter(|row| parent.as_ref().is_none_or(|id| row.stories.contains(id)))
                .skip(page.offset)
                .take(page.limit)
                .collect::<Vec<_>>(),
        );
    }
    let id = knowledge::canonical_id(&project, target.unwrap_or_default(), 'R')?;
    let plan = changesets().find(|r| r.id == id).ok_or_else(|| {
        AppError::new(
            "changeset_not_found",
            format!("No changeset {id}"),
            ErrorCategory::NotFound,
        )
    })?;
    let tag = format!("cs-{}", id.to_ascii_lowercase());
    let linked: Vec<_> = facts().filter(|r| tagged(r, &tag)).collect();
    let members = groups
        .get(id.as_str())
        .map(Vec::as_slice)
        .unwrap_or_default();
    let row = summary(plan, members, linked.len(), workflow, &stories);
    let mut decision_ids = members
        .iter()
        .copied()
        .chain(tasks.iter().filter(|t| row.stories.contains(&t.id)))
        .flat_map(|t| &t.context_refs)
        .filter(|link| link.kind == ContextReferenceKind::Decision)
        .map(|link| link.id.clone())
        .collect::<HashSet<_>>();
    let decisions = knowledge::read_decisions(&project)?;
    // Preserve the original link for history, and follow its replacement(s).
    let replacements = decisions
        .iter()
        .map(|d| (&d.metadata.id, &d.metadata.superseded_by))
        .collect::<HashMap<_, _>>();
    let mut queue = decision_ids.iter().cloned().collect::<Vec<_>>();
    while let Some(old) = queue.pop() {
        if let Some(Some(id)) = replacements.get(&old)
            && decision_ids.insert(id.clone())
        {
            queue.push(id.clone());
        }
    }
    let mut view = to_value(row)?;
    view["decisions"] = json!(
        decisions
            .iter()
            .map(|d| &d.metadata)
            .filter(|d| {
                decision_ids.contains(&d.id)
                    || (d.scope == DecisionScope::Project && d.status == DecisionStatus::Accepted)
            })
            .collect::<Vec<_>>()
    );
    let ids = members.iter().map(|t| t.id.clone()).collect::<Vec<_>>();
    let by_id = tasks
        .into_iter()
        .map(|t| (t.id.clone(), t))
        .collect::<HashMap<_, _>>();
    // The managed plan document remains authoritative, even after manual edits.
    // History stays compact. Only the selected changeset includes the brief.
    let brief = resources
        .iter()
        .find(|doc| doc.metadata.id == id)
        .map(|doc| doc.body.trim())
        .unwrap_or_default();
    let heading = format!("# {}", plan.title);
    let brief = match brief.split_once('\n') {
        Some((first, rest)) if first.trim() == heading => rest.trim(),
        _ if brief == heading => "",
        _ => brief,
    };
    view["brief"] = json!(brief);
    view["workflow"] = json!(workflow);
    view["items"] = json!(
        ids.iter()
            .map(|id| step(&by_id[id], &by_id, &project.config))
            .collect::<Vec<_>>()
    );
    view["references"] = json!(linked);
    Ok(view)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_earlier_steps_can_block() {
        let edges = dependencies(3, &["3:1".into(), "3:1".into(), "3:2".into()]).unwrap();
        assert_eq!(edges[2], BTreeSet::from([0, 1]));
        for invalid in ["0:0", "1:1", "2:3", "2:0", "4:1", "bad", "1:x"] {
            assert!(dependencies(3, &[invalid.to_owned()]).is_err());
        }
    }
}
