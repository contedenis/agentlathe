"use client";

import {
  ChevronRightIcon,
  FolderIcon,
  FolderPlusIcon,
  LayoutDashboardIcon,
  MoreHorizontalIcon,
  PinIcon,
  SearchIcon,
  SquarePenIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { SignOutButton } from "@/components/auth-buttons";
import { ConfirmDialog } from "@/components/chat/confirm-dialog";
import { NameDialog } from "@/components/chat/name-dialog";
import { Logo } from "@/components/logo";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  useSidebar,
} from "@/components/ui/sidebar";
import { groupChatsByDate } from "@/lib/chat-groups";
import type { ChatListRow, FolderRow } from "@/lib/chats";
import { apiRequest } from "@/lib/mutate";
import { matchesSearch } from "@/lib/search-text";
import { cn } from "@/lib/utils";

const MENU_ITEM =
  "w-full rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-muted disabled:opacity-50";

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-2 pt-3 pb-1 font-mono text-[10px] font-medium tracking-[0.16em] text-faint uppercase">
      {children}
    </p>
  );
}

export function ChatMenu({
  chat,
  folders,
  onChanged,
  onDeleted,
  triggerClassName,
}: {
  chat: Pick<ChatListRow, "id" | "title" | "pinned" | "folderId">;
  folders: FolderRow[];
  onChanged: () => void;
  onDeleted: () => void;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function save(changes: Record<string, unknown>) {
    await apiRequest(`/api/chats/${chat.id}`, {
      method: "PATCH",
      body: JSON.stringify(changes),
    });
    onChanged();
  }

  async function update(changes: Record<string, unknown>) {
    setOpen(false);
    try {
      await save(changes);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  function rename() {
    setOpen(false);
    setRenaming(true);
  }

  async function remove() {
    await apiRequest(`/api/chats/${chat.id}`, { method: "DELETE" });
    onDeleted();
  }

  return (
    <>
      <NameDialog
        open={renaming}
        onOpenChange={setRenaming}
        title="Rename chat"
        initial={chat.title}
        submitLabel="Rename"
        onSubmit={(title) => save({ title })}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete "${chat.title}"?`}
        description="Its messages are gone for you. The runs it started stay for review until they expire."
        confirmLabel="Delete chat"
        onConfirm={remove}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={`Options for ${chat.title}`}
              className={cn(
                "shrink-0 rounded p-1 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100 data-[popup-open]:opacity-100 [@media(hover:none)]:opacity-100",
                triggerClassName,
              )}
            />
          }
        >
          <MoreHorizontalIcon className="size-4" />
        </PopoverTrigger>
        <PopoverContent className="w-52 gap-0.5 p-1" align="start">
          <button type="button" className={MENU_ITEM} onClick={rename}>
            Rename
          </button>
          <button
            type="button"
            className={MENU_ITEM}
            onClick={() => update({ pinned: !chat.pinned })}
          >
            {chat.pinned ? "Unpin" : "Pin"}
          </button>
          {(folders.length > 0 || chat.folderId) && (
            <>
              <p className="px-2 pt-1.5 pb-0.5 text-[11px] text-muted-foreground">
                Move to
              </p>
              {folders.map((folder) => (
                <button
                  key={folder.id}
                  type="button"
                  className={MENU_ITEM}
                  disabled={chat.folderId === folder.id}
                  onClick={() => update({ folderId: folder.id })}
                >
                  {folder.name}
                </button>
              ))}
              {chat.folderId && (
                <button
                  type="button"
                  className={MENU_ITEM}
                  onClick={() => update({ folderId: null })}
                >
                  No folder
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className={cn(MENU_ITEM, "text-destructive")}
            onClick={() => {
              setOpen(false);
              setDeleting(true);
            }}
          >
            Delete
          </button>
        </PopoverContent>
      </Popover>
    </>
  );
}

function ChatLink({
  chat,
  folders,
  active,
  onChanged,
  onDeleted,
}: {
  chat: ChatListRow;
  folders: FolderRow[];
  active: boolean;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  return (
    <li
      className={cn(
        "group flex items-center gap-1 rounded-lg pr-1 hover:bg-sidebar-accent/70",
        active && "bg-sidebar-accent",
      )}
    >
      <Link
        href={`/chat/${chat.id}`}
        aria-current={active ? "page" : undefined}
        className={cn(
          "min-w-0 flex-1 px-2 py-1.5 text-[13px] text-sidebar-foreground/85",
          active && "font-medium text-sidebar-foreground",
        )}
      >
        <span className="block truncate">{chat.title}</span>
        {chat.agentName && (
          <span className="block truncate text-[11px] text-muted-foreground">
            {chat.agentName}
          </span>
        )}
      </Link>
      <ChatMenu
        chat={chat}
        folders={folders}
        onChanged={onChanged}
        onDeleted={onDeleted}
      />
    </li>
  );
}

function FolderSection({
  folder,
  children,
  searching,
  onChanged,
}: {
  folder: FolderRow;
  children: React.ReactNode;
  searching: boolean;
  onChanged: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const open = searching || !collapsed;
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function rename(name: string) {
    await apiRequest(`/api/chat-folders/${folder.id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
    onChanged();
  }

  async function remove() {
    await apiRequest(`/api/chat-folders/${folder.id}`, { method: "DELETE" });
    onChanged();
  }

  return (
    <li>
      <div className="group flex items-center gap-1 rounded-md pr-1 hover:bg-sidebar-accent">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setCollapsed(open)}
          className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-[13px]"
        >
          <ChevronRightIcon
            className={cn(
              "size-3 shrink-0 transition-transform",
              open && "rotate-90",
            )}
          />
          <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{folder.name}</span>
        </button>
        <Popover open={menu} onOpenChange={setMenu}>
          <PopoverTrigger
            render={
              <button
                type="button"
                aria-label={`Options for folder ${folder.name}`}
                className="shrink-0 rounded p-1 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100 data-[popup-open]:opacity-100"
              />
            }
          >
            <MoreHorizontalIcon className="size-3.5" />
          </PopoverTrigger>
          <PopoverContent className="w-44 gap-0.5 p-1" align="start">
            <button
              type="button"
              className={MENU_ITEM}
              onClick={() => {
                setMenu(false);
                setRenaming(true);
              }}
            >
              Rename
            </button>
            <button
              type="button"
              className={cn(MENU_ITEM, "text-destructive")}
              onClick={() => {
                setMenu(false);
                setDeleting(true);
              }}
            >
              Delete folder
            </button>
          </PopoverContent>
        </Popover>
      </div>
      {open && <ul className="ml-3 flex flex-col gap-0.5">{children}</ul>}
      <NameDialog
        open={renaming}
        onOpenChange={setRenaming}
        title="Rename folder"
        initial={folder.name}
        submitLabel="Rename"
        onSubmit={rename}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete the folder "${folder.name}"?`}
        description="Its chats are kept, outside any folder."
        confirmLabel="Delete folder"
        onConfirm={remove}
      />
    </li>
  );
}

export function ChatSidebar({
  chats,
  folders,
  userName,
  showDashboard,
}: {
  chats: ChatListRow[];
  folders: FolderRow[];
  userName: string;
  showDashboard: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { setOpenMobile } = useSidebar();
  const [query, setQuery] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);

  const shownPath = useRef(pathname);
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
  }, []);

  useEffect(() => {
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
    setOpenMobile(false);
  }, [pathname, setOpenMobile]);

  const needle = query.trim();
  const shown = needle
    ? chats.filter((chat) => matchesSearch(chat.title, needle))
    : chats;
  const pinned = shown.filter((chat) => chat.pinned);
  const loose = shown.filter((chat) => !chat.pinned && !chat.folderId);
  const dated = now
    ? groupChatsByDate(loose, now)
    : loose.length > 0
      ? [{ label: "Chats", chats: loose }]
      : [];
  const refresh = () => router.refresh();

  function link(chat: ChatListRow) {
    const active = pathname === `/chat/${chat.id}`;
    return (
      <ChatLink
        key={chat.id}
        chat={chat}
        folders={folders}
        active={active}
        onChanged={refresh}
        onDeleted={() => {
          if (active) router.push("/chat");
          refresh();
        }}
      />
    );
  }

  async function newFolder(name: string) {
    await apiRequest("/api/chat-folders", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
    refresh();
  }

  return (
    <>
      <SidebarHeader className="gap-2.5 p-3">
        <Link
          href="/chat"
          className="flex items-center gap-2 px-2 py-1 text-lg font-semibold tracking-tight"
        >
          <Logo />
        </Link>
        <Link
          href="/chat"
          className={cn(
            buttonVariants({ variant: "outline" }),
            "justify-start rounded-lg",
          )}
        >
          <SquarePenIcon />
          New chat
        </Link>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chats"
            aria-label="Search chats"
            className="h-8 rounded-lg border-transparent bg-sidebar-accent/60 pl-8 text-[13px]"
          />
        </div>
      </SidebarHeader>
      <NameDialog
        open={creatingFolder}
        onOpenChange={setCreatingFolder}
        title="New folder"
        submitLabel="Create"
        onSubmit={newFolder}
      />
      <SidebarContent className="px-3">
        <nav aria-label="Chats" className="flex flex-col pb-3">
          {pinned.length > 0 && (
            <>
              <SectionLabel>
                <span className="inline-flex items-center gap-1">
                  <PinIcon className="size-2.5" />
                  Pinned
                </span>
              </SectionLabel>
              <ul className="flex flex-col gap-0.5">{pinned.map(link)}</ul>
            </>
          )}
          <div className="flex items-center justify-between pr-1">
            <SectionLabel>Folders</SectionLabel>
            <button
              type="button"
              onClick={() => setCreatingFolder(true)}
              aria-label="New folder"
              title="New folder"
              className="mt-2 rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <FolderPlusIcon className="size-3.5" />
            </button>
          </div>
          <ul className="flex flex-col gap-0.5">
            {folders.map((folder) => {
              const inside = shown.filter(
                (chat) => !chat.pinned && chat.folderId === folder.id,
              );
              if (needle && inside.length === 0) return null;
              return (
                <FolderSection
                  key={folder.id}
                  folder={folder}
                  searching={needle !== ""}
                  onChanged={refresh}
                >
                  {inside.length === 0 ? (
                    <li className="px-2 py-1 text-[12px] text-muted-foreground">
                      Empty
                    </li>
                  ) : (
                    inside.map(link)
                  )}
                </FolderSection>
              );
            })}
          </ul>
          {dated.map((group) => (
            <section key={group.label} aria-label={group.label}>
              <SectionLabel>{group.label}</SectionLabel>
              <ul className="flex flex-col gap-0.5">{group.chats.map(link)}</ul>
            </section>
          ))}
          {shown.length === 0 && (
            <p className="px-2 pt-3 text-[12.5px] text-muted-foreground">
              {needle ? "No chat matches." : "No chats yet."}
            </p>
          )}
        </nav>
      </SidebarContent>
      <SidebarFooter className="gap-1.5 p-3">
        {showDashboard && (
          <Link
            href="/"
            className={cn(
              buttonVariants({ variant: "ghost", size: "sm" }),
              "justify-start text-muted-foreground",
            )}
          >
            <LayoutDashboardIcon />
            Dashboard
          </Link>
        )}
        <div className="flex items-center justify-between gap-2 rounded-lg border bg-card px-2.5 py-2">
          <span className="min-w-0 truncate text-[12.5px] font-medium">
            {userName}
          </span>
          <SignOutButton variant="ghost" />
        </div>
      </SidebarFooter>
    </>
  );
}
