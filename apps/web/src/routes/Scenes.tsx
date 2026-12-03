import { SCENE_NAME_MAX, type Scene } from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ConfirmButton } from "../components/ConfirmButton.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { formatDateTime } from "../lib/format.ts";
import { formValues } from "../lib/validation.ts";
import {
	activateScene,
	createScene,
	deleteScene,
	renameScene,
	scenesQuery,
	updateScene,
} from "../lib/widgets.ts";

/**
 * Scenes (E8.7, ADR 0028): named table setups the DM prepares at any time and activates in
 * one go. Activation asks first, because it replaces the widgets' current state.
 */
export function Scenes({ campaignId }: { campaignId: string }) {
	const { t } = useTranslation();
	const scenes = useQuery(scenesQuery(campaignId));
	return (
		<section aria-labelledby="scenes-title" className="card">
			<h2 id="scenes-title">{t("scenes.title")}</h2>
			<p className="muted">{t("scenes.hint")}</p>
			{scenes.isPending ? (
				<Loading />
			) : scenes.isError ? (
				<ErrorMessage error={scenes.error} onRetry={() => void scenes.refetch()} />
			) : scenes.data.scenes.length === 0 ? (
				<p className="muted">{t("scenes.none")}</p>
			) : (
				<ul aria-label={t("scenes.title")}>
					{scenes.data.scenes.map((scene) => (
						<SceneRow key={scene.id} campaignId={campaignId} scene={scene} />
					))}
				</ul>
			)}
			<CreateScene campaignId={campaignId} />
		</section>
	);
}

function useScenesRefresh(campaignId: string) {
	const queryClient = useQueryClient();
	return () => void queryClient.invalidateQueries({ queryKey: ["campaigns", campaignId] });
}

function CreateScene({ campaignId }: { campaignId: string }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const refresh = useScenesRefresh(campaignId);
	const form = useRef<HTMLFormElement>(null);
	const create = useMutation({
		mutationFn: (name: string) =>
			createScene(campaignId, name, logger.action("scene.create_submitted", { campaignId })),
		onSuccess: () => form.current?.reset(),
		onSettled: refresh,
	});
	return (
		<Form
			ref={form}
			onSubmit={(event) => {
				event.preventDefault();
				create.mutate(formValues(event.currentTarget, "name").name);
			}}
		>
			<TextInput
				name="name"
				label={t("scenes.name")}
				maxLength={SCENE_NAME_MAX}
				validate={(value) => (value.trim() === "" ? t("validation.required") : undefined)}
			/>
			{create.isError && <ErrorMessage error={create.error} />}
			<Button type="submit" isPending={create.isPending}>
				{t("scenes.create")}
			</Button>
		</Form>
	);
}

function SceneRow({ campaignId, scene }: { campaignId: string; scene: Scene }) {
	const { t, i18n } = useTranslation();
	const logger = useLogger();
	const refresh = useScenesRefresh(campaignId);
	const [renaming, setRenaming] = useState(false);
	const meta = { campaignId, sceneId: scene.id };
	const activate = useMutation({
		mutationFn: () =>
			activateScene(campaignId, scene.id, logger.action("scene.activate_confirmed", meta)),
		onSettled: refresh,
	});
	const update = useMutation({
		mutationFn: () =>
			updateScene(campaignId, scene.id, logger.action("scene.update_confirmed", meta)),
		onSettled: refresh,
	});
	const remove = useMutation({
		mutationFn: () =>
			deleteScene(campaignId, scene.id, logger.action("scene.delete_confirmed", meta)),
		onSettled: refresh,
	});
	const rename = useMutation({
		mutationFn: (name: string) =>
			renameScene(campaignId, scene.id, name, logger.action("scene.rename_submitted", meta)),
		onSuccess: () => setRenaming(false),
		onSettled: refresh,
	});
	const error = activate.error ?? update.error ?? remove.error ?? rename.error;

	return (
		<li>
			<strong>{scene.name}</strong>{" "}
			<span className="muted">
				{t("scenes.summary", {
					count: scene.widgets,
					date: formatDateTime(scene.updatedAt, i18n.language),
				})}
			</span>
			{error !== null && <ErrorMessage error={error} />}
			{renaming ? (
				<Form
					onSubmit={(event) => {
						event.preventDefault();
						rename.mutate(formValues(event.currentTarget, "name").name);
					}}
				>
					<TextInput
						name="name"
						label={t("scenes.newName", { name: scene.name })}
						defaultValue={scene.name}
						maxLength={SCENE_NAME_MAX}
						validate={(value) => (value.trim() === "" ? t("validation.required") : undefined)}
					/>
					<Button type="submit" isPending={rename.isPending}>
						{t("scenes.saveName")}
					</Button>
					<Button onPress={() => setRenaming(false)}>{t("common.cancel")}</Button>
				</Form>
			) : (
				<div className="toolbar">
					<ConfirmButton
						title={t("scenes.activateTitle", { name: scene.name })}
						body={t("scenes.activateBody")}
						confirmLabel={t("scenes.activate")}
						onConfirm={() => activate.mutate()}
						isPending={activate.isPending}
					>
						{t("scenes.activateNamed", { name: scene.name })}
					</ConfirmButton>
					<ConfirmButton
						title={t("scenes.updateTitle", { name: scene.name })}
						body={t("scenes.updateBody")}
						confirmLabel={t("scenes.update")}
						onConfirm={() => update.mutate()}
						isPending={update.isPending}
					>
						{t("scenes.updateNamed", { name: scene.name })}
					</ConfirmButton>
					<Button onPress={() => setRenaming(true)}>
						{t("scenes.renameNamed", { name: scene.name })}
					</Button>
					<ConfirmButton
						title={t("scenes.deleteTitle", { name: scene.name })}
						body={t("scenes.deleteBody")}
						confirmLabel={t("scenes.delete")}
						onConfirm={() => remove.mutate()}
						isPending={remove.isPending}
					>
						{t("scenes.deleteNamed", { name: scene.name })}
					</ConfirmButton>
				</div>
			)}
		</li>
	);
}
