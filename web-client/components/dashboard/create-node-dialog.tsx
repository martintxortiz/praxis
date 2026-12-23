"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Select } from "@base-ui/react/select";
import {
  Checkmark,
  ChevronDown,
  Close,
  ErrorFilled,
  Search,
} from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { IconButton } from "@/components/ui/icon-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/cn";
import {
  NODE_TYPES,
  type CreatableNodeType,
  type FolderNode,
} from "@/lib/dashboard-data";
import { filterTree, hasFolder, indexTree } from "@/lib/tree";
import {
  FOCUS_RING,
  POPUP_CLASS,
  POPUP_ICON_CLASS,
  POPUP_ITEM_CLASS,
  POPUP_MOTION,
} from "@/lib/ui";
import { createWorkspaceNode } from "@/lib/workspace-actions";
import { FolderPicker } from "./folder-picker";

const SECTION_CLASS =
  "flex h-7 shrink-0 items-center bg-surface-section px-2 text-xs leading-none text-neutral-400 uppercase";
const FIELD_SURFACE = "rounded-[2px] bg-field";
const FIELD_CLASS = cn(
  FIELD_SURFACE,
  FOCUS_RING,
  "min-w-0 w-full px-2 text-neutral-100 hover:bg-field-hover",
);
const BUTTON_CLASS = cn(
  "inline-flex h-7 w-full cursor-pointer items-center justify-center rounded-[2px] px-3",
  FOCUS_RING,
);

function FieldRow({
  as: Tag = "div",
  label,
  required,
  className,
  children,
}: {
  as?: "div" | "label";
  label: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag
      className={cn(
        "grid grid-cols-[max(6rem,26%)_minmax(0,1fr)] items-start gap-2 pl-2",
        className,
      )}
    >
      <span className="flex h-7 items-center justify-between text-neutral-300">
        {label}
        {required && (
          <span aria-hidden="true" className="text-accent">
            *
          </span>
        )}
      </span>
      {children}
    </Tag>
  );
}

function CreateNodeForm({
  parentTree,
  initialParentId,
  onCreated,
  onClose,
}: {
  parentTree: FolderNode | null;
  initialParentId?: string;
  onCreated?: (parentId: string) => void;
  onClose: () => void;
}) {
  const rootId = parentTree?.id ?? "";
  const [type, setType] = useState<CreatableNodeType>("SCHEMATIC");
  const [parentId, setParentId] = useState(initialParentId ?? rootId);
  const [parentQuery, setParentQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [customName, setCustomName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const resolvedParentId = hasFolder(parentTree, parentId) ? parentId : rootId;
  const activeType =
    NODE_TYPES.find((item) => item.value === type) ?? NODE_TYPES[0];
  const ActiveIcon = activeType.icon;
  const name = customName ?? `Untitled ${activeType.label}`;

  const isSearching = parentQuery.trim().length > 0;
  const visibleParent = useMemo(
    () => (parentTree ? (filterTree([parentTree], parentQuery)[0] ?? null) : null),
    [parentTree, parentQuery],
  );
  const openIds = useMemo(() => {
    if (!visibleParent) return new Set<string>();
    const allGroups = indexTree([visibleParent]).groupIds;
    return new Set(
      isSearching ? allGroups : allGroups.filter((id) => !collapsed.has(id)),
    );
  }, [visibleParent, isSearching, collapsed]);

  const toggleGroup = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!name.trim() || !resolvedParentId || pending) return;
    const description = String(
      new FormData(e.currentTarget).get("description") ?? "",
    );
    setError(null);

    startTransition(async () => {
      const result = await createWorkspaceNode({
        name,
        type,
        parent_id: resolvedParentId,
        description,
      });

      if (!result.ok) {
        if (mountedRef.current) setError(result.error);
        return;
      }

      onCreated?.(resolvedParentId);
      if (mountedRef.current) onClose();
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col gap-2 pt-2">
        <h3 className={SECTION_CLASS}>Properties</h3>

        <FieldRow label="Type" required>
          <Select.Root
            items={NODE_TYPES}
            value={type}
            onValueChange={(value) => {
              if (value) setType(value);
            }}
          >
            <Select.Trigger
              aria-label="Type"
              className={cn(
                FIELD_CLASS,
                "flex h-7 max-w-60 cursor-pointer items-center justify-between gap-2",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <ActiveIcon size={16} className="shrink-0 text-neutral-400" />
                <Select.Value className="truncate" />
              </span>
              <Select.Icon className="shrink-0 text-neutral-400">
                <ChevronDown size={16} />
              </Select.Icon>
            </Select.Trigger>
            <Select.Portal>
              <Select.Positioner className="z-50 outline-none" sideOffset={4}>
                <Select.Popup
                  className={cn(POPUP_CLASS, "min-w-[var(--anchor-width)]")}
                >
                  <Select.List className="flex flex-col gap-px">
                    {NODE_TYPES.map(({ value, label, icon: Icon }) => (
                      <Select.Item
                        key={value}
                        value={value}
                        className={cn(
                          POPUP_ITEM_CLASS,
                          "justify-between pr-1",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Icon size={16} className={POPUP_ICON_CLASS} />
                          <Select.ItemText className="truncate">
                            {label}
                          </Select.ItemText>
                        </span>
                        <Select.ItemIndicator className="shrink-0 text-accent">
                          <Checkmark size={16} />
                        </Select.ItemIndicator>
                      </Select.Item>
                    ))}
                  </Select.List>
                </Select.Popup>
              </Select.Positioner>
            </Select.Portal>
          </Select.Root>
        </FieldRow>

        <FieldRow as="label" label="Name" required>
          <input
            type="text"
            required
            autoFocus
            value={name}
            onChange={(e) => setCustomName(e.target.value)}
            onFocus={(e) => {
              if (customName === null) e.currentTarget.select();
            }}
            className={cn(FIELD_CLASS, "h-7")}
          />
        </FieldRow>

        <FieldRow as="label" label="Description">
          <textarea
            name="description"
            rows={2}
            className={cn(FIELD_CLASS, "resize-none py-1")}
          />
        </FieldRow>

        <h3 className={cn(SECTION_CLASS, "mt-2")}>Location</h3>

        <FieldRow
          label="Save in"
          required
          className="min-h-28 flex-1 [contain:size]"
        >
          <div className="flex min-h-0 flex-col gap-2 self-stretch">
            <label
              className={cn(
                FIELD_SURFACE,
                "flex h-7 shrink-0 cursor-text items-center gap-2 px-2 text-neutral-100 hover:bg-field-hover focus-within:outline-1 focus-within:outline-neutral-400",
              )}
            >
              <Search size={16} className="shrink-0 text-neutral-400" />
              <input
                type="text"
                value={parentQuery}
                onChange={(e) => setParentQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && parentQuery) {
                    e.stopPropagation();
                    setParentQuery("");
                  }
                }}
                aria-label="Filter parent"
                className="w-full min-w-0 bg-transparent outline-none"
              />
            </label>

            <ScrollArea className={FIELD_SURFACE} contentClassName="p-1">
              {visibleParent ? (
                <FolderPicker
                  root={visibleParent}
                  openIds={openIds}
                  selectedId={resolvedParentId}
                  onToggle={toggleGroup}
                  onSelect={setParentId}
                />
              ) : (
                <div role="status" className="p-1 text-neutral-400">
                  No matches
                </div>
              )}
            </ScrollArea>
          </div>
        </FieldRow>

        {error && (
          <div
            role="alert"
            className="flex shrink-0 items-center gap-2 text-[13px] text-danger"
          >
            <ErrorFilled size={16} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      <div className="grid shrink-0 grid-cols-2 gap-2 pt-4">
        <Dialog.Close
          type="button"
          className={cn(
            BUTTON_CLASS,
            "bg-surface-raised text-neutral-200 hover:bg-surface-raised-hover",
          )}
        >
          Cancel
        </Dialog.Close>
        <button
          type="submit"
          disabled={!name.trim() || !resolvedParentId || pending}
          className={cn(
            BUTTON_CLASS,
            "relative bg-accent font-medium text-white enabled:hover:brightness-110 disabled:cursor-not-allowed",
            !pending && "disabled:bg-surface-control disabled:text-neutral-500",
          )}
        >
          <span className={cn(pending && "invisible")}>Create</span>
          {pending && (
            <span className="absolute inset-0 flex items-center justify-center">
              <CircularDots size={16} />
            </span>
          )}
        </button>
      </div>
    </form>
  );
}

export function CreateNodeDialog({
  open,
  session,
  onOpenChange,
  parentTree,
  initialParentId,
  onCreated,
}: {
  open: boolean;
  /** Incremented each time the dialog opens so reopening during close fade starts fresh. */
  session: number;
  onOpenChange: (open: boolean) => void;
  parentTree: FolderNode | null;
  /** Group preselected under "Save in"; defaults to the root. */
  initialParentId?: string;
  onCreated?: (parentId: string) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop
          className={cn("fixed inset-0 z-40 bg-black/20", POPUP_MOTION)}
        />

        <Dialog.Popup
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex h-132 max-h-[calc(100dvh-2rem)] w-180 max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-[2px] bg-surface-dialog px-3 pt-1.5 pb-3 text-[13px] text-neutral-100",
            POPUP_MOTION,
          )}
        >
          <div className="flex h-10 shrink-0 items-center justify-between pl-2">
            <Dialog.Title className="text-[15px] font-normal text-neutral-100">
              Create new workspace
            </Dialog.Title>
            <Dialog.Close
              render={
                <IconButton
                  icon={Close}
                  label="Close"
                  className="hover:bg-surface-control"
                />
              }
            />
          </div>

          <CreateNodeForm
            key={session}
            parentTree={parentTree}
            initialParentId={initialParentId}
            onCreated={onCreated}
            onClose={() => onOpenChange(false)}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
