import {
	METADATA_KEY_MAX,
	METADATA_VALUE_MAX,
	type MetadataEntry,
	PAGE_TITLE_MAX,
	type PageView,
	TAG_MAX,
	TAGS_PER_PAGE,
} from "@arathos/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ConfirmButton } from "../components/ConfirmButton.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { deletePage, imageUrl, updatePageDetails, uploadImage } from "../lib/pages.ts";

/** Thumbnail, tags and metadata as readers see them (E5.3). */
export function PageSummaryBlock({ campaignId, page }: { campaignId: string; page: PageView }) {
	const { t } = useTranslation();
	return (
		<div className="page-summary">
			{page.thumbnail === null ? (
				<div
					className="thumbnail thumbnail-placeholder"
					role="img"
					aria-label={t("details.noThumbnail")}
				/>
			) : (
				<img
					className="thumbnail"
					src={imageUrl(campaignId, page.id, page.thumbnail)}
					alt={t("details.thumbnailOf", { title: page.title })}
				/>
			)}
			<div>
				{page.tags.length > 0 && (
					<ul className="tags" aria-label={t("details.tags")}>
						{page.tags.map((tag) => (
							<li key={tag} className="badge">
								{tag}
							</li>
						))}
					</ul>
				)}
				{page.metadata.length > 0 && (
					<dl className="metadata" aria-label={t("details.metadata")}>
						{page.metadata.map((entry, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: keys may repeat
							<div key={index}>
								<dt>{entry.key}</dt>
								<dd>{entry.value}</dd>
							</div>
						))}
					</dl>
				)}
			</div>
		</div>
	);
}

/**
 * Rename, thumbnail, tags and metadata, and deleting the page: its owner or a DM of its
 * home campaign (E5.3, E5.11).
 */
export function PageDetailsEditor({ campaignId, page }: { campaignId: string; page: PageView }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const [title, setTitle] = useState(page.title);
	const [tags, setTags] = useState(page.tags);
	const [newTag, setNewTag] = useState("");
	// Rows carry a local id so React keeps each row's inputs as rows move.
	const withIds = (entries: MetadataEntry[]) =>
		entries.map((e) => ({ ...e, id: crypto.randomUUID() }));
	const [metadata, setMetadata] = useState(withIds(page.metadata));
	const file = useRef<HTMLInputElement>(null);
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] });

	const save = useMutation({
		mutationFn: () =>
			updatePageDetails(
				campaignId,
				page.id,
				{
					title,
					tags,
					metadata: metadata
						.filter((entry) => entry.key.trim() !== "")
						.map(({ key, value }) => ({ key, value })),
				},
				logger.action("wiki.details_saved", { pageId: page.id }),
			),
		onSuccess: () => {
			setOpen(false);
			void refresh();
		},
	});
	const thumbnail = useMutation({
		mutationFn: async (picked: File | null) => {
			const name =
				picked === null
					? null
					: (
							await uploadImage(
								campaignId,
								page.id,
								picked,
								logger.action("wiki.thumbnail_uploaded", { pageId: page.id }),
							)
						).name;
			await updatePageDetails(campaignId, page.id, { thumbnail: name });
		},
		onSettled: () => void refresh(),
	});
	const remove = useMutation({
		mutationFn: () =>
			deletePage(
				campaignId,
				page.id,
				logger.action("wiki.page_delete_confirmed", { pageId: page.id }),
			),
		onSuccess: () => {
			void refresh();
			void navigate({ to: "/wiki", replace: true });
		},
	});

	const addTag = () => {
		const tag = newTag.trim();
		if (tag === "" || tags.some((t) => t.toLocaleLowerCase() === tag.toLocaleLowerCase())) return;
		setTags([...tags, tag]);
		setNewTag("");
	};
	const moveEntry = (index: number, by: number) => {
		const next = [...metadata];
		const [entry] = next.splice(index, 1);
		if (entry !== undefined) next.splice(index + by, 0, entry);
		setMetadata(next);
	};

	return (
		<div className="toolbar">
			{!open && (
				<Button
					onPress={() => {
						setTitle(page.title);
						setTags(page.tags);
						setMetadata(withIds(page.metadata));
						setOpen(true);
					}}
				>
					{t("details.edit")}
				</Button>
			)}
			<Button onPress={() => file.current?.click()} isPending={thumbnail.isPending}>
				{page.thumbnail === null ? t("details.uploadThumbnail") : t("details.replaceThumbnail")}
			</Button>
			<input
				ref={file}
				type="file"
				accept="image/png,image/jpeg,image/webp,image/gif"
				hidden
				aria-label={t("details.thumbnailFile")}
				onChange={(event) => {
					const picked = event.currentTarget.files?.[0];
					if (picked !== undefined) thumbnail.mutate(picked);
					event.currentTarget.value = "";
				}}
			/>
			{page.thumbnail !== null && (
				<Button onPress={() => thumbnail.mutate(null)}>{t("details.removeThumbnail")}</Button>
			)}
			<ConfirmButton
				title={t("details.deleteTitle", { title: page.title })}
				body={t("details.deleteBody")}
				confirmLabel={t("details.delete")}
				onConfirm={() => remove.mutate()}
				isPending={remove.isPending}
			>
				{t("details.deletePage", { title: page.title })}
			</ConfirmButton>
			{thumbnail.isError && <ErrorMessage error={thumbnail.error} />}
			{remove.isError && <ErrorMessage error={remove.error} />}
			{open && (
				<section aria-label={t("details.edit")} className="card">
					<TextInput
						label={t("details.title")}
						value={title}
						onChange={setTitle}
						maxLength={PAGE_TITLE_MAX}
					/>
					<h3>{t("details.tags")}</h3>
					<ul className="tags" aria-label={t("details.tags")}>
						{tags.map((tag) => (
							<li key={tag} className="badge">
								{tag}{" "}
								<Button onPress={() => setTags(tags.filter((t) => t !== tag))}>
									{t("details.removeTag", { tag })}
								</Button>
							</li>
						))}
					</ul>
					{tags.length < TAGS_PER_PAGE && (
						<div className="toolbar">
							<TextInput
								label={t("details.newTag")}
								value={newTag}
								onChange={setNewTag}
								maxLength={TAG_MAX}
							/>
							<Button onPress={addTag}>{t("details.addTag")}</Button>
						</div>
					)}
					<h3>{t("details.metadata")}</h3>
					{metadata.map((entry, index) => (
						<fieldset key={entry.id} className="toolbar">
							<legend>{t("details.entry", { n: index + 1 })}</legend>
							<TextInput
								label={t("details.key")}
								value={entry.key}
								maxLength={METADATA_KEY_MAX}
								onChange={(key) =>
									setMetadata(metadata.map((e, i) => (i === index ? { ...e, key } : e)))
								}
							/>
							<TextInput
								label={t("details.value")}
								value={entry.value}
								maxLength={METADATA_VALUE_MAX}
								onChange={(value) =>
									setMetadata(metadata.map((e, i) => (i === index ? { ...e, value } : e)))
								}
							/>
							<Button isDisabled={index === 0} onPress={() => moveEntry(index, -1)}>
								{t("details.up")}
							</Button>
							<Button
								isDisabled={index === metadata.length - 1}
								onPress={() => moveEntry(index, 1)}
							>
								{t("details.down")}
							</Button>
							<Button onPress={() => setMetadata(metadata.filter((_, i) => i !== index))}>
								{t("details.removeEntry")}
							</Button>
						</fieldset>
					))}
					<Button onPress={() => setMetadata([...metadata, ...withIds([{ key: "", value: "" }])])}>
						{t("details.addEntry")}
					</Button>
					{save.isError && <ErrorMessage error={save.error} />}
					<div className="toolbar">
						<Button data-variant="primary" onPress={() => save.mutate()} isPending={save.isPending}>
							{t("page.save")}
						</Button>
						<Button onPress={() => setOpen(false)}>{t("common.cancel")}</Button>
					</div>
				</section>
			)}
		</div>
	);
}
