import {
	type Draft,
	type HiddenInfo,
	type LinkTargets,
	lockResultSchema,
	type PageView,
	SECTION_TITLE_MAX,
	type SectionView,
	titleKeyOf,
	WIKI_DRAFT,
	WIKI_FORCE_UNLOCK,
	WIKI_LOCK,
	WIKI_UNLOCK,
} from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link as RouterLink, useParams, useRouter } from "@tanstack/react-router";
import { type ComponentProps, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useOpenEditor } from "../app/editing.tsx";
import { useLiveCampaign } from "../app/live.ts";
import { useLogger } from "../app/logger-context.tsx";
import { useRealtime, useRealtimeStatus } from "../app/realtime-context.tsx";
import { ConfirmButton } from "../components/ConfirmButton.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { MarkdownEditor } from "../components/MarkdownEditor.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { ApiError } from "../lib/api.ts";
import { meQuery } from "../lib/auth.ts";
import { campaignsQuery } from "../lib/campaigns.ts";
import { dropLocalDraft, keepLocalDraft, localDraft } from "../lib/local-drafts.ts";
import { renderMarkdown, sectionAnchor } from "../lib/markdown.tsx";
import {
	addToCampaign,
	campaignChoicesQuery,
	createSection,
	deleteSection,
	imageUrl,
	moveHome,
	moveSection,
	pageQuery,
	pagesQuery,
	type ResourceRef,
	setVisibility,
	share,
	shareCandidatesQuery,
	unshare,
	updateSection,
	uploadImage,
} from "../lib/pages.ts";
import { CommandError } from "../lib/realtime.ts";
import { NotFound } from "./NotFound.tsx";
import { PageDetailsEditor, PageSummaryBlock } from "./PageDetails.tsx";
import { WikiSearchBar } from "./WikiSearch.tsx";

/**
 * A wiki page as this viewer may read it (E5.1, E6). The campaign in the address is the
 * current campaign (ADR 0020). Section editing arrives with E5.4.
 */
export function Page() {
	const { campaignId, pageId } = useParams({ strict: false }) as {
		campaignId: string;
		pageId: string;
	};
	const page = useQuery(pageQuery(campaignId, pageId));
	// Losing access (hidden, unshared, removed) turns the page into the 404 page at once.
	const revoked = useLiveCampaign(campaignId);

	if (revoked) return <NotFound />;
	if (page.error instanceof ApiError && page.error.code === "common.not_found") return <NotFound />;
	if (page.isPending) return <Loading />;
	if (page.isError) return <ErrorMessage error={page.error} onRetry={() => void page.refetch()} />;
	return <PageBody campaignId={campaignId} page={page.data} />;
}

function PageBody({ campaignId, page }: { campaignId: string; page: PageView }) {
	const { t } = useTranslation();
	const header = page.sections.find((s) => s.kind === "header");
	const sections = page.sections.filter((s) => s.kind === "section");
	const ref: ResourceRef = { campaignId, kind: "pages", id: page.id };
	return (
		<article>
			<WikiSearchBar campaignId={campaignId} />
			<h1>{page.title}</h1>
			<HiddenMark hidden={page.hidden} />
			<PageSummaryBlock campaignId={campaignId} page={page} />
			{page.rights.editDetails && <PageDetailsEditor campaignId={campaignId} page={page} />}
			<p className="muted">
				{t("page.campaigns", { names: page.campaigns.map((c) => c.name).join(", ") })}
			</p>
			<ResourceControls
				resource={ref}
				label={page.title}
				hidden={page.hidden}
				manage={page.rights.manage}
				moveHome={page.rights.moveHome}
				shares={page.shares}
				homeChoices={page.campaigns}
			/>
			{page.rights.addToCampaign && <AddToCampaign campaignId={campaignId} pageId={page.id} />}
			{header !== undefined && <Section campaignId={campaignId} section={header} page={page} />}
			{sections.length === 0 && <p>{t("page.noSections")}</p>}
			{sections.map((section, index) => (
				<Section
					key={section.id}
					campaignId={campaignId}
					section={section}
					page={page}
					isFirst={index === 0}
					isLast={index === sections.length - 1}
				/>
			))}
			<AddSection campaignId={campaignId} page={page} />
			<Backlinks page={page} />
		</article>
	);
}

/** Links inside the app navigate without reloading; missing pages are marked (ADR 0021). */
function MarkdownLink({
	missing,
	href,
	children,
	...props
}: ComponentProps<"a"> & { missing: boolean }) {
	const { t } = useTranslation();
	const router = useRouter();
	const internal = href?.startsWith("/") ?? false;
	return (
		<>
			<a
				{...props}
				href={href}
				onClick={(event) => {
					if (!internal || href === undefined || event.defaultPrevented) return;
					event.preventDefault();
					router.history.push(href);
				}}
			>
				{children}
			</a>
			{missing && <> {t("page.notCreated")}</>}
		</>
	);
}

export function Markdown({
	markdown,
	links,
	campaignId,
	pageId,
}: {
	markdown: string;
	links: LinkTargets;
	campaignId: string;
	pageId: string;
}) {
	return (
		<div>
			{renderMarkdown(markdown, {
				campaignId,
				links,
				Link: MarkdownLink,
				imageUrl: (name) => imageUrl(campaignId, pageId, name),
			})}
		</div>
	);
}

/** Preview links resolve against the readable pages of the current campaign. */
function usePreviewLinks(campaignId: string, page: PageView): LinkTargets {
	const pages = useQuery(pagesQuery(campaignId));
	return useMemo(() => {
		const links: LinkTargets = {};
		for (const section of page.sections) Object.assign(links, section.links);
		for (const p of pages.data ?? []) links[titleKeyOf(p.title)] = { pageId: p.id, campaignId };
		return links;
	}, [page, pages.data, campaignId]);
}

interface EditorProps {
	campaignId: string;
	page: PageView;
	heading: string;
	initialTitle: string;
	initialMarkdown: string;
	showTitle: boolean;
	/** Only new sections: start hidden, so a secret is never seen by others (E5.4). */
	showHidden: boolean;
	isPending: boolean;
	error: unknown;
	onSave: (content: { title: string; markdown: string; hidden: boolean }) => void;
	onCancel: () => void;
	/** Every change, for autosaving a draft (E5.7). */
	onChange?: (content: { title: string; markdown: string }) => void;
	/** Shown above the editor, such as "resumed your draft". */
	notice?: ReactNode;
}

/** The section editor with its rendered preview beside it (E5.5, ADR 0021). */
function SectionEditor(props: EditorProps) {
	const { t } = useTranslation();
	useOpenEditor();
	const offline = useRealtimeStatus() === "reconnecting";
	const [title, setTitleState] = useState(props.initialTitle);
	const [markdown, setMarkdownState] = useState(props.initialMarkdown);
	const setTitle = (value: string) => {
		setTitleState(value);
		props.onChange?.({ title: value, markdown });
	};
	const setMarkdown = (value: string) => {
		setMarkdownState(value);
		props.onChange?.({ title, markdown: value });
	};
	const [hidden, setHidden] = useState(false);
	const links = usePreviewLinks(props.campaignId, props.page);
	const logger = useLogger();
	const file = useRef<HTMLInputElement>(null);
	const [insert, setInsert] = useState<{ text: string; n: number }>();
	// Uploading inserts `![[name]]` at the cursor; the image belongs to the page (E5.9).
	const upload = useMutation({
		mutationFn: (picked: File) =>
			uploadImage(
				props.campaignId,
				props.page.id,
				picked,
				logger.action("wiki.image_upload_started", { pageId: props.page.id }),
			),
		onSuccess: ({ name }) => setInsert({ text: `![[${name}]]`, n: Date.now() }),
	});
	const pages = useQuery(pagesQuery(props.campaignId));
	return (
		<section aria-label={props.heading} className="card">
			<h3>{props.heading}</h3>
			{props.notice}
			{props.showTitle && (
				<TextInput
					label={t("page.sectionTitle")}
					value={title}
					onChange={setTitle}
					maxLength={SECTION_TITLE_MAX}
				/>
			)}
			{props.showHidden && (
				<Checkbox isSelected={hidden} onChange={setHidden}>
					{t("page.startHidden")}
				</Checkbox>
			)}
			<div className="editor-grid">
				<div>
					<MarkdownEditor
						label={t("page.markdown")}
						value={markdown}
						onChange={setMarkdown}
						pageTitles={(pages.data ?? []).map((p) => p.title)}
						insert={insert}
					/>
					<Button onPress={() => file.current?.click()} isPending={upload.isPending}>
						{t("page.uploadImage")}
					</Button>
					<input
						ref={file}
						type="file"
						accept="image/png,image/jpeg,image/webp,image/gif"
						hidden
						aria-label={t("page.imageFile")}
						onChange={(event) => {
							const picked = event.currentTarget.files?.[0];
							if (picked !== undefined) upload.mutate(picked);
							event.currentTarget.value = "";
						}}
					/>
					{upload.isError && <ErrorMessage error={upload.error} />}
				</div>
				<section aria-label={t("page.preview")} className="preview">
					<h4>{t("page.preview")}</h4>
					<Markdown
						markdown={markdown}
						links={links}
						campaignId={props.campaignId}
						pageId={props.page.id}
					/>
				</section>
			</div>
			{props.error !== null && props.error !== undefined && <ErrorMessage error={props.error} />}
			<Button
				data-variant="primary"
				onPress={() => props.onSave({ title, markdown, hidden })}
				isPending={props.isPending}
				// Saving waits for the connection; typing goes on, kept as a draft (E10.5).
				isDisabled={offline}
			>
				{t("page.save")}
			</Button>{" "}
			<Button onPress={props.onCancel}>{t("common.cancel")}</Button>
		</section>
	);
}

/** Any reader adds their own section (E5.4). */
function AddSection({ campaignId, page }: { campaignId: string; page: PageView }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const add = useMutation({
		mutationFn: (content: { title: string; markdown: string; hidden: boolean }) =>
			createSection(
				campaignId,
				page.id,
				{
					title: content.title,
					markdown: content.markdown,
					visibility: content.hidden ? "hidden" : "revealed",
				},
				logger.action("wiki.section_add_saved", { pageId: page.id }),
			),
		onSuccess: () => {
			setOpen(false);
			void queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] });
		},
	});
	if (!open) return <Button onPress={() => setOpen(true)}>{t("page.addSection")}</Button>;
	return (
		<SectionEditor
			campaignId={campaignId}
			page={page}
			heading={t("page.newSection")}
			initialTitle=""
			initialMarkdown=""
			showTitle
			showHidden
			isPending={add.isPending}
			error={add.error}
			onSave={(content) => add.mutate(content)}
			onCancel={() => setOpen(false)}
		/>
	);
}

/** Pages linking here, from sections the viewer can read (E5.8). */
function Backlinks({ page }: { page: PageView }) {
	const { t } = useTranslation();
	return (
		<section aria-label={t("page.backlinks")} className="card">
			<h2>{t("page.backlinks")}</h2>
			{page.backlinks.length === 0 ? (
				<p>{t("page.noBacklinks")}</p>
			) : (
				<ul>
					{page.backlinks.map((link) => (
						<li key={link.pageId}>
							<RouterLink
								to="/campaigns/$campaignId/pages/$pageId"
								params={{ campaignId: link.campaignId, pageId: link.pageId }}
							>
								{link.title}
							</RouterLink>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

function Section({
	campaignId,
	section,
	page,
	isFirst = true,
	isLast = true,
}: {
	campaignId: string;
	section: SectionView;
	page: PageView;
	isFirst?: boolean;
	isLast?: boolean;
}) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const realtime = useRealtime();
	const me = useQuery(meQuery);
	// Editing holds the section's lock; `draft` is what the editor resumed (E5.6, E5.7).
	const [editing, setEditing] = useState<{ draft: Draft | null; key: number } | null>(null);
	const [notice, setNotice] = useState<unknown>(null);
	const sawMyLock = useRef(false);
	const autosave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const ref = { campaignId, sectionId: section.id };
	const lockedByOther =
		section.lockedBy !== null && section.lockedBy.userId !== me.data?.id ? section.lockedBy : null;
	const header = section.kind === "header";
	const title = header
		? t("page.introduction")
		: section.title === ""
			? t("page.untitledSection")
			: section.title;
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] });
	const save = useMutation({
		mutationFn: (content: { title: string; markdown: string }) =>
			updateSection(
				campaignId,
				section.id,
				{ ...content, version: section.version },
				logger.action("wiki.section_saved", { sectionId: section.id }),
			),
		onSuccess: () => {
			clearTimeout(autosave.current);
			dropLocal();
			setEditing(null);
			void refresh();
		},
	});
	const userId = me.data?.id ?? "";
	const dropLocal = () => dropLocalDraft(userId, section.id);
	const startEditing = async () => {
		setNotice(null);
		try {
			const result = lockResultSchema.parse(await realtime.command(WIKI_LOCK, ref));
			sawMyLock.current = false;
			// The server's draft first; this browser's copy if the server has none (E10.5).
			const draft = result.draft ?? localDraft(userId, section.id);
			setEditing({ draft, key: Date.now() });
		} catch (error) {
			setNotice(error);
		}
	};
	const stopEditing = (discard: boolean) => {
		clearTimeout(autosave.current);
		if (discard) dropLocal();
		void realtime.command(WIKI_UNLOCK, { ...ref, discard }).catch(() => undefined);
		setEditing(null);
	};
	const discardDraft = async () => {
		dropLocal();
		await realtime.command(WIKI_UNLOCK, { ...ref, discard: true }).catch(() => undefined);
		await startEditing();
	};
	const saveDraft = (content: { title: string; markdown: string }) => {
		keepLocalDraft(userId, section.id, { ...content, baseVersion: section.version });
		clearTimeout(autosave.current);
		autosave.current = setTimeout(() => {
			void realtime.command(WIKI_DRAFT, { ...ref, ...content }).catch(() => undefined);
		}, 1000);
	};
	const remove = useMutation({
		mutationFn: () =>
			deleteSection(
				campaignId,
				section.id,
				logger.action("wiki.section_delete_confirmed", { sectionId: section.id }),
			),
		onSettled: () => void refresh(),
	});
	const forceUnlock = useMutation({
		mutationFn: () => realtime.command(WIKI_FORCE_UNLOCK, ref),
		onSettled: () => void refresh(),
	});
	// The lock can end while editing (a DM released it): the text is kept as a draft.
	useEffect(() => {
		if (editing === null) return;
		if (section.lockedBy?.userId === me.data?.id) sawMyLock.current = true;
		else if (sawMyLock.current) {
			clearTimeout(autosave.current);
			setEditing(null);
			setNotice(new CommandError("section.not_locked"));
		}
	}, [editing, section.lockedBy, me.data?.id]);
	useEffect(() => () => clearTimeout(autosave.current), []);
	const move = useMutation({
		mutationFn: (direction: "up" | "down") =>
			moveSection(
				campaignId,
				section.id,
				direction,
				logger.action("wiki.section_moved", { sectionId: section.id, direction }),
			),
		onSettled: () => void refresh(),
	});

	if (editing !== null) {
		return (
			<SectionEditor
				key={editing.key}
				campaignId={campaignId}
				page={page}
				heading={t("page.editing", { name: title })}
				initialTitle={editing.draft?.title ?? section.title}
				initialMarkdown={editing.draft?.markdown ?? section.markdown}
				showTitle={!header}
				showHidden={false}
				isPending={save.isPending}
				error={save.error}
				onSave={({ title: newTitle, markdown }) => save.mutate({ title: newTitle, markdown })}
				onCancel={() => stopEditing(true)}
				onChange={saveDraft}
				notice={
					editing.draft !== null && (
						<p className="muted">
							{t("page.draftResumed")}{" "}
							<Button onPress={() => void discardDraft()}>{t("page.discardDraft")}</Button>
						</p>
					)
				}
			/>
		);
	}
	return (
		<section
			aria-label={title}
			id={header ? undefined : sectionAnchor(section.title)}
			className="card"
		>
			{!header && <h2>{title}</h2>}
			<HiddenMark hidden={section.hidden} />
			{lockedByOther !== null && (
				<p className="muted">
					<span className="badge">
						{t("page.beingEdited", { username: lockedByOther.username })}
					</span>
				</p>
			)}
			{notice !== null && <ErrorMessage error={notice} />}
			<div className="toolbar">
				{section.rights.edit && lockedByOther === null && (
					<Button onPress={() => void startEditing()}>{t("page.edit", { name: title })}</Button>
				)}
				{section.rights.delete && lockedByOther === null && (
					<ConfirmButton
						title={t("page.deleteSectionTitle", { name: title })}
						body={t("page.deleteSectionBody")}
						confirmLabel={t("page.deleteSection")}
						onConfirm={() => remove.mutate()}
						isPending={remove.isPending}
					>
						{t("page.deleteSectionFor", { name: title })}
					</ConfirmButton>
				)}
				{section.rights.forceUnlock && (
					<ConfirmButton
						title={t("page.forceUnlockTitle", { username: lockedByOther?.username ?? "" })}
						body={t("page.forceUnlockBody", { username: lockedByOther?.username ?? "" })}
						confirmLabel={t("page.forceUnlock")}
						onConfirm={() => forceUnlock.mutate()}
						isPending={forceUnlock.isPending}
					>
						{t("page.forceUnlockFor", { name: title })}
					</ConfirmButton>
				)}
				{section.rights.reorder && !isFirst && (
					<Button onPress={() => move.mutate("up")} isPending={move.isPending}>
						{t("page.moveUp", { name: title })}
					</Button>
				)}
				{section.rights.reorder && !isLast && (
					<Button onPress={() => move.mutate("down")} isPending={move.isPending}>
						{t("page.moveDown", { name: title })}
					</Button>
				)}
			</div>
			{move.isError && <ErrorMessage error={move.error} />}
			{remove.isError && <ErrorMessage error={remove.error} />}
			<ResourceControls
				resource={{ campaignId, kind: "sections", id: section.id }}
				label={title}
				hidden={section.hidden}
				manage={section.rights.manage}
				moveHome={section.rights.moveHome}
				shares={section.shares}
				homeChoices={page.campaigns}
			/>
			<Markdown
				markdown={section.markdown}
				links={section.links}
				campaignId={campaignId}
				pageId={page.id}
			/>
		</section>
	);
}

/** The hidden indicator (E6.4): home campaign for readers, owner for DMs. */
function HiddenMark({ hidden }: { hidden: HiddenInfo | null }) {
	const { t } = useTranslation();
	if (hidden === null) return null;
	let detail: string;
	if (hidden.owner !== undefined) {
		detail = t("page.hiddenForDm", {
			owner: hidden.owner.username,
			campaign: hidden.homeCampaign.name,
		});
	} else if (hidden.mine) {
		detail = t("page.hiddenMine", { campaign: hidden.homeCampaign.name });
	} else {
		detail = t("page.hiddenShared", { campaign: hidden.homeCampaign.name });
	}
	return (
		<p className="hidden-note">
			<span className="badge badge-hidden">{t("page.hidden")}</span>
			{detail}
		</p>
	);
}

interface ControlsProps {
	resource: ResourceRef;
	/** Names the page or section in button labels. */
	label: string;
	hidden: HiddenInfo | null;
	manage: boolean;
	moveHome: boolean;
	shares: { userId: string; username: string }[] | undefined;
	homeChoices: { id: string; name: string }[];
}

/** Hide, reveal, share and move home (E6.1–E6.3, E5.13), for those allowed to. */
export function ResourceControls({
	resource,
	label,
	hidden,
	manage,
	moveHome: canMove,
	shares,
	homeChoices,
}: ControlsProps) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const myCampaigns = useQuery({ ...campaignsQuery, enabled: canMove });
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: ["campaigns", resource.campaignId] });
	const meta = { kind: resource.kind, resourceId: resource.id };

	const visibility = useMutation({
		mutationFn: () =>
			setVisibility(
				resource,
				hidden === null ? "hidden" : "revealed",
				logger.action(hidden === null ? "wiki.hide_pressed" : "wiki.reveal_pressed", meta),
			),
		onSettled: () => void refresh(),
	});
	const home = useMutation({
		mutationFn: (campaignId: string) =>
			moveHome(resource, campaignId, logger.action("wiki.move_home_pressed", meta)),
		onSettled: () => void refresh(),
	});

	if (!manage && !canMove) return null;
	const mine = new Set((myCampaigns.data ?? []).map((c) => c.id));
	const targets = homeChoices.filter((c) => mine.has(c.id) && c.id !== hidden?.homeCampaign.id);
	return (
		<div className="toolbar">
			{manage && (
				<Button onPress={() => visibility.mutate()} isPending={visibility.isPending}>
					{hidden === null ? t("page.hide", { name: label }) : t("page.reveal", { name: label })}
				</Button>
			)}
			{visibility.isError && <ErrorMessage error={visibility.error} />}
			{manage && hidden !== null && shares !== undefined && (
				<ShareList resource={resource} label={label} shares={shares} />
			)}
			{canMove &&
				targets.map((campaign) => (
					<Button
						key={campaign.id}
						onPress={() => home.mutate(campaign.id)}
						isPending={home.isPending}
					>
						{t("page.moveHome", { name: label, campaign: campaign.name })}
					</Button>
				))}
			{home.isError && <ErrorMessage error={home.error} />}
		</div>
	);
}

function ShareList({
	resource,
	label,
	shares,
}: {
	resource: ResourceRef;
	label: string;
	shares: { userId: string; username: string }[];
}) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const candidates = useQuery({ ...shareCandidatesQuery(resource), enabled: open });
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: ["campaigns", resource.campaignId] });
	const meta = { kind: resource.kind, resourceId: resource.id };
	const add = useMutation({
		mutationFn: (userId: string) =>
			share(
				resource,
				userId,
				logger.action("wiki.share_pressed", { ...meta, targetUserId: userId }),
			),
		onSettled: () => void refresh(),
	});
	const remove = useMutation({
		mutationFn: (userId: string) =>
			unshare(
				resource,
				userId,
				logger.action("wiki.unshare_pressed", { ...meta, targetUserId: userId }),
			),
		onSettled: () => void refresh(),
	});
	const shared = new Set(shares.map((s) => s.userId));

	return (
		<section aria-label={t("page.shareList", { name: label })}>
			<h3>{t("page.shareList", { name: label })}</h3>
			{shares.length === 0 ? (
				<p>{t("page.sharedWithNobody")}</p>
			) : (
				<ul>
					{shares.map((person) => (
						<li key={person.userId}>
							{person.username}{" "}
							<Button onPress={() => remove.mutate(person.userId)} isPending={remove.isPending}>
								{t("page.unshare", { username: person.username })}
							</Button>
						</li>
					))}
				</ul>
			)}
			{!open && <Button onPress={() => setOpen(true)}>{t("page.shareWithSomeone")}</Button>}
			{open && candidates.isPending && <Loading />}
			{open && candidates.isError && <ErrorMessage error={candidates.error} />}
			{open && candidates.isSuccess && (
				<ul aria-label={t("page.shareCandidates")}>
					{candidates.data
						.filter((person) => !shared.has(person.userId))
						.map((person) => (
							<li key={person.userId}>
								<Button onPress={() => add.mutate(person.userId)} isPending={add.isPending}>
									{t("page.shareWith", { username: person.username })}
								</Button>
							</li>
						))}
				</ul>
			)}
			{(add.isError || remove.isError) && <ErrorMessage error={add.error ?? remove.error} />}
		</section>
	);
}

/** Adds the page to another campaign after a confirmation (E5.12). */
function AddToCampaign({ campaignId, pageId }: { campaignId: string; pageId: string }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const choices = useQuery({ ...campaignChoicesQuery(campaignId, pageId), enabled: open });
	const add = useMutation({
		mutationFn: (target: string) =>
			addToCampaign(
				campaignId,
				pageId,
				target,
				logger.action("wiki.add_to_campaign_confirmed", { pageId, targetCampaignId: target }),
			),
		onSettled: () => void queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] }),
	});
	return (
		<section aria-label={t("page.addToCampaign")}>
			{!open && <Button onPress={() => setOpen(true)}>{t("page.addToCampaign")}</Button>}
			{open && choices.isPending && <Loading />}
			{open && choices.isError && <ErrorMessage error={choices.error} />}
			{open && choices.isSuccess && choices.data.length === 0 && (
				<p>{t("page.noOtherCampaigns")}</p>
			)}
			{open && choices.isSuccess && choices.data.length > 0 && (
				<ul aria-label={t("page.addToCampaign")}>
					{choices.data.map((campaign) => (
						<li key={campaign.id}>
							<ConfirmButton
								title={t("page.addTitle", { campaign: campaign.name })}
								body={t("page.addBody", { campaign: campaign.name })}
								confirmLabel={t("page.addConfirm")}
								onConfirm={() => add.mutate(campaign.id)}
								isPending={add.isPending}
							>
								{t("page.addTo", { campaign: campaign.name })}
							</ConfirmButton>
						</li>
					))}
				</ul>
			)}
			{add.isError && <ErrorMessage error={add.error} />}
		</section>
	);
}
