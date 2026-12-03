import type { PartyView } from "@arathos/widget-party";
import type { ReactNode } from "react";

type Entry = PartyView["entries"][number];

/**
 * One party entry (E9.4): the page's thumbnail (or the placeholder) with a field above it,
 * one on its left and one at its bottom right. `field` renders each field's content.
 */
export function PartyEntry({
	entry,
	imageUrl,
	field,
}: {
	entry: Entry;
	imageUrl: string;
	field: (name: "top" | "left" | "bottomRight") => ReactNode;
}) {
	return (
		<div className="party-entry">
			<div className="party-top">{field("top")}</div>
			<div className="party-left">{field("left")}</div>
			<div className="party-picture">
				{entry.thumbnail ? (
					<img className="thumbnail" src={imageUrl} alt="" />
				) : (
					<div className="thumbnail thumbnail-placeholder" />
				)}
				<div className="party-bottom-right">{field("bottomRight")}</div>
			</div>
		</div>
	);
}
