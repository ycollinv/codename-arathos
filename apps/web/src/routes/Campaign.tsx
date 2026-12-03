import { type Member, PAGE_TITLE_MAX } from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLiveCampaign } from "../app/live.ts";
import { useLogger } from "../app/logger-context.tsx";
import { ConfirmButton } from "../components/ConfirmButton.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { ApiError } from "../lib/api.ts";
import { meQuery } from "../lib/auth.ts";
import {
	accountSearchQuery,
	addMember,
	campaignQuery,
	changeRole,
	membersQuery,
	removeMember,
} from "../lib/campaigns.ts";
import { createPage, pagesQuery } from "../lib/pages.ts";
import { formValues } from "../lib/validation.ts";
import { NotFound } from "./NotFound.tsx";

/** A campaign: its members for everyone in it (E3.5); adding, roles and removal for DMs (E3.3–E3.6). */
export function Campaign() {
	const { t } = useTranslation();
	const { campaignId } = useParams({ strict: false }) as { campaignId: string };
	const campaign = useQuery(campaignQuery(campaignId));
	const revoked = useLiveCampaign(campaignId);

	if (revoked) return <NotFound />;
	if (campaign.error instanceof ApiError && campaign.error.code === "common.not_found")
		return <NotFound />;
	if (campaign.isPending) return <Loading />;
	if (campaign.isError)
		return <ErrorMessage error={campaign.error} onRetry={() => void campaign.refetch()} />;

	const isDm = campaign.data.role === "dm";
	return (
		<>
			<h1>{campaign.data.name}</h1>
			<p>{t("campaign.yourRole", { role: t(`roles.${campaign.data.role}`) })}</p>
			<p>
				<Link to="/campaigns/$campaignId/game" params={{ campaignId }}>
					{t("campaign.game")}
				</Link>
			</p>
			{isDm && (
				<Link to="/campaigns/$campaignId/settings" params={{ campaignId }}>
					{t("campaign.settings")}
				</Link>
			)}
			<Pages campaignId={campaignId} />
			<Members campaignId={campaignId} isDm={isDm} />
			{isDm && <AddMember campaignId={campaignId} />}
		</>
	);
}

/** The campaign's pages the viewer may read, and creating one (E5.1). */
function Pages({ campaignId }: { campaignId: string }) {
	const { t } = useTranslation();
	const pages = useQuery(pagesQuery(campaignId));

	return (
		<section aria-labelledby="pages-heading" className="card">
			<h2 id="pages-heading">{t("campaign.pages")}</h2>
			{pages.isPending && <Loading />}
			{pages.isError && <ErrorMessage error={pages.error} onRetry={() => void pages.refetch()} />}
			{pages.isSuccess && pages.data.length === 0 && <p>{t("campaign.noPages")}</p>}
			{pages.isSuccess && pages.data.length > 0 && (
				<ul aria-label={t("campaign.pages")}>
					{pages.data.map((page) => (
						<li key={page.id}>
							<Link
								to="/campaigns/$campaignId/pages/$pageId"
								params={{ campaignId, pageId: page.id }}
							>
								{page.title}
							</Link>
							{page.hidden && (
								<>
									{" "}
									<span className="badge badge-hidden">{t("page.hidden")}</span>
								</>
							)}
						</li>
					))}
				</ul>
			)}
			<CreatePageForm campaignId={campaignId} />
		</section>
	);
}

/** Creates a page in a campaign and opens it (E5.1). */
export function CreatePageForm({ campaignId }: { campaignId: string }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const form = useRef<HTMLFormElement>(null);
	const create = useMutation({
		mutationFn: (title: string) =>
			createPage(campaignId, title, logger.action("wiki.page_create_submitted", { campaignId })),
		onSuccess: (page) => {
			form.current?.reset();
			void queryClient.invalidateQueries({ queryKey: pagesQuery(campaignId).queryKey });
			void navigate({
				to: "/campaigns/$campaignId/pages/$pageId",
				params: { campaignId, pageId: page.id },
			});
		},
	});
	return (
		<Form
			ref={form}
			onSubmit={(event) => {
				event.preventDefault();
				create.mutate(formValues(event.currentTarget, "title").title);
			}}
		>
			<TextInput
				name="title"
				label={t("fields.pageTitle")}
				maxLength={PAGE_TITLE_MAX}
				validate={(value) => (value.trim() === "" ? t("validation.required") : undefined)}
			/>
			{create.isError && <ErrorMessage error={create.error} />}
			<Button type="submit" isPending={create.isPending}>
				{t("campaign.createPage")}
			</Button>
		</Form>
	);
}

function Members({ campaignId, isDm }: { campaignId: string; isDm: boolean }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const me = useQuery(meQuery);
	const members = useQuery(membersQuery(campaignId));
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: membersQuery(campaignId).queryKey });

	const role = useMutation({
		mutationFn: (member: Member) =>
			changeRole(
				campaignId,
				member.userId,
				member.role === "dm" ? "player" : "dm",
				logger.action("campaign.role_change_confirmed", {
					campaignId,
					targetUserId: member.userId,
				}),
			),
		onSettled: () => void refresh(),
	});
	const remove = useMutation({
		mutationFn: (member: Member) =>
			removeMember(
				campaignId,
				member.userId,
				logger.action("campaign.member_remove_confirmed", {
					campaignId,
					targetUserId: member.userId,
				}),
			),
		onSettled: () => void refresh(),
	});

	return (
		<section aria-labelledby="members-heading" className="card">
			<h2 id="members-heading">{t("campaign.members")}</h2>
			{members.isPending && <Loading />}
			{members.isError && (
				<ErrorMessage error={members.error} onRetry={() => void members.refetch()} />
			)}
			{role.isError && <ErrorMessage error={role.error} />}
			{remove.isError && <ErrorMessage error={remove.error} />}
			{members.isSuccess && (
				<ul>
					{members.data.map((member) => (
						<li key={member.userId}>
							{member.username} ({t(`roles.${member.role}`)})
							{isDm && member.userId !== me.data?.id && (
								<>
									{" "}
									{member.role === "player" ? (
										<Button onPress={() => role.mutate(member)} isPending={role.isPending}>
											{t("campaign.makeDm", { username: member.username })}
										</Button>
									) : (
										<ConfirmButton
											title={t("campaign.demoteTitle", { username: member.username })}
											body={t("campaign.demoteBody", { username: member.username })}
											confirmLabel={t("campaign.demote")}
											onConfirm={() => role.mutate(member)}
											isPending={role.isPending}
										>
											{t("campaign.makePlayer", { username: member.username })}
										</ConfirmButton>
									)}{" "}
									<ConfirmButton
										title={t("campaign.removeTitle", { username: member.username })}
										body={t("campaign.removeBody", { username: member.username })}
										confirmLabel={t("campaign.remove")}
										onConfirm={() => remove.mutate(member)}
										isPending={remove.isPending}
									>
										{t("campaign.removeMember", { username: member.username })}
									</ConfirmButton>
								</>
							)}
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

function AddMember({ campaignId }: { campaignId: string }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const [query, setQuery] = useState("");
	const results = useQuery(accountSearchQuery(campaignId, query));

	const add = useMutation({
		mutationFn: (userId: string) =>
			addMember(
				campaignId,
				userId,
				logger.action("campaign.member_add_pressed", { campaignId, targetUserId: userId }),
			),
		onSuccess: () => {
			setQuery("");
			void queryClient.invalidateQueries({ queryKey: membersQuery(campaignId).queryKey });
		},
	});

	return (
		<section aria-labelledby="add-member-heading" className="card">
			<h2 id="add-member-heading">{t("campaign.addMember")}</h2>
			<TextInput label={t("campaign.findAccount")} value={query} onChange={setQuery} />
			{results.isFetching && <Loading />}
			{results.isError && <ErrorMessage error={results.error} />}
			{results.isSuccess && results.data.length === 0 && <p>{t("campaign.noAccounts")}</p>}
			{results.isSuccess && results.data.length > 0 && (
				<ul aria-label={t("campaign.results")}>
					{results.data.map((account) => (
						<li key={account.userId}>
							<Button onPress={() => add.mutate(account.userId)} isPending={add.isPending}>
								{t("campaign.add", { username: account.username })}
							</Button>
						</li>
					))}
				</ul>
			)}
			{add.isError && <ErrorMessage error={add.error} />}
		</section>
	);
}
