import { useState } from "react";
import { formatDate, istDateKey } from "../lib/format";
import { TASK_STATUSES, workspaceId, type BidTask } from "../lib/store";

interface Props {
  tasks: BidTask[];
  owner?: string;
  paused: boolean;
  onChange: (tasks: BidTask[]) => void;
}

export default function BidTasks({ tasks, owner, paused, onChange }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const completed = tasks.filter(task => task.status === "done" || task.status === "reviewed").length;
  const today = istDateKey(Date.now())!;
  const save = (task: BidTask) => {
    onChange(editing ? tasks.map(t => t.id === editing ? task : t) : [...tasks, task]);
    setEditing(null);
  };
  return (
    <details className="mt-3 border-t border-ink-100 pt-2">
      <summary className="cursor-pointer py-1 text-sm font-medium text-accent-700">
        Bid tasks {tasks.length > 0 && <span className="ml-1 text-xs text-ink-500">{completed} of {tasks.length} complete</span>}
      </summary>
      <ul className="divide-y divide-ink-100">
        {tasks.map(task => {
          const overdue = !paused && task.dueDate && task.dueDate < today && task.status !== "done" && task.status !== "reviewed";
          return (
            <li key={task.id} className="py-2 text-sm">
              {editing === task.id ? (
                <TaskForm task={task} onSave={save} onCancel={() => setEditing(null)} />
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-auto [overflow-wrap:anywhere]">
                    <p className="font-medium">{task.title}</p>
                    <p className="text-xs text-ink-600">
                      {task.owner || "Unassigned"}
                      {task.dueDate && <span className={overdue ? "font-semibold text-red-700" : ""}>
                        {" · "}{overdue ? "Overdue" : "Due"} {formatDate(task.dueDate)}
                      </span>}
                    </p>
                    {task.evidence && <p className="mt-1 whitespace-pre-wrap text-xs text-ink-600">{task.evidence}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select className="input capitalize" aria-label={`Task status for ${task.title}`} value={task.status}
                      onChange={e => onChange(tasks.map(t => t.id === task.id ? { ...t, status: e.target.value as BidTask["status"] } : t))}>
                      {TASK_STATUSES.map(status => <option value={status} key={status}>{status}</option>)}
                    </select>
                    <button className="btn" aria-label={`Edit task ${task.title}`} onClick={() => setEditing(task.id)}>Edit</button>
                    <button className="p-1 text-xs text-red-700 hover:underline" aria-label={`Remove task ${task.title}`}
                      onClick={() => onChange(tasks.filter(t => t.id !== task.id))}>Remove</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!editing && <TaskForm owner={owner} onSave={save} />}
    </details>
  );
}

function TaskForm({ task, owner, onSave, onCancel }: {
  task?: BidTask;
  owner?: string;
  onSave: (task: BidTask) => void;
  onCancel?: () => void;
}) {
  return (
    <form className="mt-2 grid min-w-0 gap-3 rounded-lg bg-ink-50 p-3 text-xs font-medium text-ink-600 sm:grid-cols-4"
      onSubmit={e => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        const field = (name: string) => String(fields.get(name) ?? "").trim();
        if (!field("title")) return;
        onSave({
          id: task?.id ?? workspaceId(), status: task?.status ?? "open", title: field("title"),
          owner: field("owner"), dueDate: field("dueDate") || undefined, evidence: field("evidence"),
        });
        e.currentTarget.reset();
      }}>
      <label className="min-w-0 sm:col-span-2">Task
        <input required pattern=".*\S.*" name="title" defaultValue={task?.title} maxLength={300}
          className="input mt-1 w-full" placeholder="Prepare the signed price schedule" />
      </label>
      <label className="min-w-0">Task owner
        <input name="owner" defaultValue={task?.owner ?? owner} maxLength={120} className="input mt-1 w-full" />
      </label>
      <label className="min-w-0">Due date
        <input type="date" name="dueDate" defaultValue={task?.dueDate} className="input mt-1 w-full" />
      </label>
      <label className="min-w-0 sm:col-span-3">Evidence or instructions
        <input name="evidence" defaultValue={task?.evidence} maxLength={2000}
          className="input mt-1 w-full" placeholder="Document name, page or clause" />
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <button type="submit" className="btn btn-primary">{task ? "Save task" : "Add task"}</button>
        {onCancel && <button type="button" className="btn" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
