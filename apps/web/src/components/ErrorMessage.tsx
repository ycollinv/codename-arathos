import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { ApiError } from "../lib/api.ts";

interface ErrorMessageProps {
	error: unknown;
	onRetry?: () => void;
}

/** Error state with an optional retry (story E12.3). Text comes from the error code. */
export function ErrorMessage({ error, onRetry }: ErrorMessageProps) {
	const { t } = useTranslation();
	const apiError = error instanceof ApiError ? error : undefined;
	return (
		<div role="alert">
			<p>{t("errors.title")}</p>
			<p>{t(apiError?.messageKey ?? "errors.common.internal")}</p>
			{apiError !== undefined && (
				<p>{t("errors.reference", { correlationId: apiError.correlationId })}</p>
			)}
			{onRetry !== undefined && <Button onPress={onRetry}>{t("common.retry")}</Button>}
		</div>
	);
}
