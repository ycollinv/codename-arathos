import { useTranslation } from "react-i18next";

/** Loading state (story E12.1); announced to screen readers. */
export function Loading() {
	const { t } = useTranslation();
	return (
		<p role="status" aria-live="polite">
			{t("common.loading")}
		</p>
	);
}
