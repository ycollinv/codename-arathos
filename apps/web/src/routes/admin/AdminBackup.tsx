import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Button, Dialog, DialogTrigger, FileTrigger, Heading, Modal } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../../app/logger-context.tsx";
import { ErrorMessage } from "../../components/ErrorMessage.tsx";
import { backupUrl, restoreBackup } from "../../lib/admin.ts";
import { clearTabAccount } from "../../lib/tab-account.ts";

/** Backups (stories E1.5, E1.6): download one, or restore one after a confirmation. */
export function AdminBackup() {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const router = useRouter();
	const [file, setFile] = useState<File>();

	const restore = useMutation({
		mutationFn: (archive: File) => restoreBackup(archive, logger.action("admin.restore_confirmed")),
		// A restore signs everyone out, this tab included.
		onSuccess: () => {
			clearTabAccount();
			queryClient.clear();
			router.history.push("/sign-in");
		},
	});

	return (
		<>
			<h1>{t("admin.backup.title")}</h1>

			<h2>{t("admin.backup.downloadTitle")}</h2>
			<p>{t("admin.backup.downloadBody")}</p>
			<a href={backupUrl()} download onClick={() => logger.action("admin.backup_downloaded")}>
				{t("admin.backup.download")}
			</a>

			<h2>{t("admin.backup.restoreTitle")}</h2>
			<p>{t("admin.backup.restoreBody")}</p>
			<FileTrigger
				acceptedFileTypes={[".gz", "application/gzip"]}
				onSelect={(files) => setFile(files?.[0])}
			>
				<Button>{t("admin.backup.choose")}</Button>
			</FileTrigger>
			{file !== undefined && <p>{t("admin.backup.chosen", { name: file.name })}</p>}
			<DialogTrigger>
				<Button isDisabled={file === undefined} isPending={restore.isPending}>
					{t("admin.backup.restore")}
				</Button>
				<Modal>
					<Dialog role="alertdialog">
						{({ close }) => (
							<>
								<Heading slot="title">{t("admin.backup.confirmTitle")}</Heading>
								<p>{t("admin.backup.confirmBody")}</p>
								<Button onPress={close}>{t("common.cancel")}</Button>{" "}
								<Button
									onPress={() => {
										close();
										if (file !== undefined) restore.mutate(file);
									}}
								>
									{t("admin.backup.confirm")}
								</Button>
							</>
						)}
					</Dialog>
				</Modal>
			</DialogTrigger>
			{restore.isError && <ErrorMessage error={restore.error} />}
		</>
	);
}
