import { useMutation } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { joinSession } from "../lib/sessions.ts";
import { formValues } from "../lib/validation.ts";

/**
 * `/join` and `/join/<code>` (E7.3): a member joins their campaign's live session and
 * lands in its game view. Signing in first is handled by the route guard.
 */
export function Join() {
	const { t } = useTranslation();
	const logger = useLogger();
	const navigate = useNavigate();
	const { code } = useParams({ strict: false }) as { code?: string };
	const join = useMutation({
		mutationFn: (value: string) => joinSession(value, logger.action("session.join_submitted")),
		onSuccess: ({ campaignId }) =>
			void navigate({ to: "/campaigns/$campaignId/game", params: { campaignId }, replace: true }),
	});
	// `/join/<code>` skips typing; it tries once.
	const tried = useRef(false);
	useEffect(() => {
		if (code === undefined || tried.current) return;
		tried.current = true;
		join.mutate(code);
	}, [code, join]);

	return (
		<>
			<h1>{t("join.title")}</h1>
			<p>{t("join.body")}</p>
			<Form
				onSubmit={(event) => {
					event.preventDefault();
					join.mutate(formValues(event.currentTarget, "code").code);
				}}
			>
				<TextInput
					name="code"
					label={t("join.code")}
					defaultValue={code ?? ""}
					autoComplete="off"
					validate={(value) => (value.trim() === "" ? t("validation.required") : undefined)}
				/>
				{join.isError && <ErrorMessage error={join.error} />}
				<Button type="submit" isPending={join.isPending}>
					{t("join.submit")}
				</Button>
			</Form>
		</>
	);
}
