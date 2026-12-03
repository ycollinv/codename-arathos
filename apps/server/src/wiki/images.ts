import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { IMAGE_MAX_BYTES } from "@arathos/shared";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { pageImages } from "../db/schema.ts";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../logging/logger.ts";
import type { PageService } from "./pages.ts";

const ASSETS = "assets";

/** The image type, read from the file's first bytes; the name and declared type don't count. */
export function sniffImage(bytes: Uint8Array): { mime: string; ext: string } | undefined {
	const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
	if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
		return { mime: "image/png", ext: "png" };
	if (starts(0xff, 0xd8, 0xff)) return { mime: "image/jpeg", ext: "jpg" };
	if (starts(0x47, 0x49, 0x46, 0x38)) return { mime: "image/gif", ext: "gif" };
	if (
		starts(0x52, 0x49, 0x46, 0x46) &&
		bytes[8] === 0x57 &&
		bytes[9] === 0x45 &&
		bytes[10] === 0x42 &&
		bytes[11] === 0x50
	)
		return { mime: "image/webp", ext: "webp" };
	return undefined;
}

/** A safe file name for `![[name]]`: letters, digits, dots, hyphens and underscores. */
export function imageName(original: string, ext: string): string {
	const base = (original.split(/[\\/]/).pop() ?? "")
		.replace(/\.[^.]*$/, "")
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.replace(/[^\w.-]+/g, "-")
		.split("-")
		.filter((part) => part !== "")
		.join("-")
		.slice(0, 60);
	return `${base === "" ? "image" : base}.${ext}`;
}

/**
 * Uploaded images (E5.9, ADR 0025). Files are stored once per content hash in the assets
 * folder (which backups include); each page names its own images. Reading goes through
 * `PageService.readableImage`, so an image is served only to those who can read where
 * it is used.
 */
export class WikiImages {
	constructor(
		private readonly deps: {
			db: Db;
			logger: Logger;
			pages: PageService;
			dataDir: string;
			now?: () => number;
		},
	) {
		deps.pages.setImagesReleased((hashes) => this.removeUnused(hashes));
	}

	async upload(
		campaignId: string,
		pageId: string,
		userId: string,
		file: { bytes: Uint8Array; name: string },
	): Promise<{ name: string }> {
		this.deps.pages.assertCanUpload(campaignId, pageId, userId);
		if (file.bytes.length > IMAGE_MAX_BYTES) throw new AppError("common.payload_too_large");
		const type = sniffImage(file.bytes);
		if (type === undefined) throw new AppError("image.unsupported");
		const hash = new Bun.CryptoHasher("sha256").update(file.bytes).digest("hex");
		const path = this.pathOf(hash);
		if (!existsSync(path)) {
			mkdirSync(join(path, ".."), { recursive: true });
			await Bun.write(path, file.bytes);
		}
		const existing = this.deps.db
			.select()
			.from(pageImages)
			.where(eq(pageImages.pageId, pageId))
			.all();
		const same = existing.find((image) => image.hash === hash);
		if (same !== undefined) return { name: same.name };
		const taken = new Set(existing.map((image) => image.name));
		const wanted = imageName(file.name, type.ext);
		let name = wanted;
		for (let n = 2; taken.has(name); n++) name = wanted.replace(/(\.\w+)$/, `-${n}$1`);
		this.deps.db
			.insert(pageImages)
			.values({
				pageId,
				name,
				hash,
				mime: type.mime,
				bytes: file.bytes.length,
				createdAt: (this.deps.now ?? Date.now)(),
			})
			.run();
		this.deps.logger.info({ campaignId, pageId, bytes: file.bytes.length }, "wiki.image_uploaded");
		return { name };
	}

	/** The file of an image the viewer may see; 404 otherwise. */
	read(campaignId: string, pageId: string, name: string, userId: string) {
		const image = this.deps.pages.readableImage(campaignId, pageId, name, userId);
		return { file: Bun.file(this.pathOf(image.hash)), mime: image.mime };
	}

	/** The file of an image on the display view (E9.2); 404 otherwise. */
	readForDisplay(sectionId: string, name: string) {
		const image = this.deps.pages.displayImage(sectionId, name);
		return { file: Bun.file(this.pathOf(image.hash)), mime: image.mime };
	}

	private pathOf(hash: string): string {
		return join(this.deps.dataDir, ASSETS, hash.slice(0, 2), hash);
	}

	/** Deletes files no page uses any more. */
	private removeUnused(hashes: string[]): void {
		for (const hash of new Set(hashes)) {
			const used = this.deps.db
				.select({ hash: pageImages.hash })
				.from(pageImages)
				.where(eq(pageImages.hash, hash))
				.get();
			if (used === undefined) rmSync(this.pathOf(hash), { force: true });
		}
	}
}
