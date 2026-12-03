import {
	type DashboardKind,
	type DashboardLayout,
	type DmDashboard,
	type DmWidget,
	WIDGET_TYPES,
	type WidgetType,
} from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
	Button,
	Checkbox,
	Menu,
	MenuItem,
	MenuTrigger,
	Popover,
	Tab,
	TabList,
	TabPanel,
	Tabs,
} from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ConfirmButton } from "../components/ConfirmButton.tsx";
import { DashboardGrid } from "../components/DashboardGrid.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { widgetName } from "../lib/widget-name.ts";
import { WIDGETS } from "../lib/widget-registry.ts";
import {
	addWidget,
	dashboardQuery,
	removeWidget,
	SAVE_DELAY_MS,
	saveLayout,
	updateWidget,
} from "../lib/widgets.ts";
import { CombatControls } from "../widgets/CombatControls.tsx";
import { PartyControls } from "../widgets/PartyControls.tsx";
import { RoomCodeControls } from "../widgets/RoomCodeControls.tsx";
import { WikiControls } from "../widgets/WikiControls.tsx";
import { DisplayEditor } from "./DisplayEditor.tsx";

/**
 * The DM's widgets (E8.2–E8.5): add, turn on and off, choose what players get, and
 * arrange both dashboards. Widgets' own controls arrive in phase 5.
 */
export function Dashboards({ campaignId }: { campaignId: string }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const dashboard = useQuery(dashboardQuery(campaignId));
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: dashboardQuery(campaignId).queryKey });
	const add = useMutation({
		mutationFn: (type: WidgetType) =>
			addWidget(campaignId, type, logger.action("widget.add_pressed", { campaignId, type })),
		onSettled: () => void refresh(),
	});

	if (dashboard.isPending) return <Loading />;
	if (dashboard.isError)
		return <ErrorMessage error={dashboard.error} onRetry={() => void dashboard.refetch()} />;
	const view = dashboard.data;
	if (view.role !== "dm") return null;

	return (
		<section aria-label={t("widgets.title")} className="card">
			<h2>{t("widgets.title")}</h2>
			<div className="toolbar">
				<MenuTrigger>
					<Button data-variant="primary" isPending={add.isPending}>
						{t("widgets.add")}
					</Button>
					<Popover>
						<Menu aria-label={t("widgets.add")} onAction={(key) => add.mutate(key as WidgetType)}>
							{WIDGET_TYPES.map((type) => (
								<MenuItem key={type} id={type}>
									{t(`widgets.types.${type}`)}
								</MenuItem>
							))}
						</Menu>
					</Popover>
				</MenuTrigger>
			</div>
			{add.error !== null && <ErrorMessage error={add.error} />}
			{view.widgets.length === 0 ? (
				<p className="muted">{t("widgets.none")}</p>
			) : (
				<Tabs>
					<TabList aria-label={t("widgets.dashboards")}>
						<Tab id="dm">{t("widgets.dmDashboard")}</Tab>
						<Tab id="player">{t("widgets.playerDashboard")}</Tab>
						<Tab id="display">{t("widgets.displayView")}</Tab>
					</TabList>
					<TabPanel id="dm">
						<ArrangedGrid
							campaignId={campaignId}
							kind="dm"
							label={t("widgets.dmDashboard")}
							widgets={view.widgets}
							saved={view.layouts.dm}
						>
							{(widget) => <DmPanel campaignId={campaignId} widget={widget} />}
						</ArrangedGrid>
					</TabPanel>
					<TabPanel id="player">
						<PlayerArrangement campaignId={campaignId} view={view} />
					</TabPanel>
					<TabPanel id="display">
						<DisplayEditor
							campaignId={campaignId}
							widgets={view.widgets}
							saved={view.layouts.display}
						/>
					</TabPanel>
				</Tabs>
			)}
		</section>
	);
}

/** What players will get, for the DM to arrange (E8.4, E8.5). */
function PlayerArrangement({ campaignId, view }: { campaignId: string; view: DmDashboard }) {
	const { t } = useTranslation();
	const shown = view.widgets.filter((widget) => widget.showOnPlayer);
	if (shown.length === 0) return <p className="muted">{t("widgets.noPlayerWidgets")}</p>;
	return (
		<>
			<p className="muted">{t("widgets.playerHint")}</p>
			<ArrangedGrid
				campaignId={campaignId}
				kind="player"
				label={t("widgets.playerDashboard")}
				widgets={shown}
				saved={view.layouts.player}
			>
				{(widget) => (
					<>
						<PanelHeader widget={widget} />
						{!widget.enabled && <p className="muted">{t("widgets.offForPlayers")}</p>}
					</>
				)}
			</ArrangedGrid>
		</>
	);
}

/** A grid the DM arranges; changes are saved shortly after they stop (E8.5). */
function ArrangedGrid({
	campaignId,
	kind,
	label,
	widgets,
	saved,
	children,
}: {
	campaignId: string;
	kind: DashboardKind;
	label: string;
	widgets: DmWidget[];
	saved: DashboardLayout;
	children: (widget: DmWidget) => React.ReactNode;
}) {
	const logger = useLogger();
	const queryClient = useQueryClient();
	// While a change waits to be saved, it wins over what the server last sent.
	const [draft, setDraft] = useState<DashboardLayout>();
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const save = useMutation({
		mutationFn: (layout: DashboardLayout) =>
			saveLayout(
				campaignId,
				kind,
				layout,
				logger.action("dashboard.arranged", { campaignId, kind }),
			),
		// Keep showing the change until the saved layout has been fetched back.
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: dashboardQuery(campaignId).queryKey });
			setDraft(undefined);
		},
		onError: () => setDraft(undefined),
	});
	useEffect(() => () => clearTimeout(timer.current), []);
	const byId = new Map(widgets.map((widget) => [widget.id, widget]));

	return (
		<>
			{save.error !== null && <ErrorMessage error={save.error} />}
			<DashboardGrid
				ids={widgets.map((widget) => widget.id)}
				layout={draft ?? saved}
				editable
				label={label}
				onChange={(layout) => {
					setDraft(layout);
					clearTimeout(timer.current);
					timer.current = setTimeout(() => save.mutate(layout), SAVE_DELAY_MS);
				}}
			>
				{(id) => {
					const widget = byId.get(id);
					return widget === undefined ? null : children(widget);
				}}
			</DashboardGrid>
		</>
	);
}

/** A widget's name, and whether it is off; the drag handle on editable grids. */
function PanelHeader({
	widget,
}: {
	widget: { type: WidgetType; number: number; enabled?: boolean };
}) {
	const { t } = useTranslation();
	return (
		<h3 className="panel-handle">
			{widgetName(t, widget)}
			{widget.enabled === false && <span className="badge">{t("widgets.off")}</span>}
		</h3>
	);
}

/** A panel of the DM dashboard: the widget's settings (E8.2–E8.4). */
function DmPanel({ campaignId, widget }: { campaignId: string; widget: DmWidget }) {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const refresh = () =>
		queryClient.invalidateQueries({ queryKey: dashboardQuery(campaignId).queryKey });
	const meta = { campaignId, widgetId: widget.id };
	const update = useMutation({
		mutationFn: (change: { enabled?: boolean; showOnPlayer?: boolean }) =>
			updateWidget(
				campaignId,
				widget.id,
				change,
				logger.action("widget.settings_changed", { ...meta, ...change }),
			),
		onSettled: () => void refresh(),
	});
	const remove = useMutation({
		mutationFn: () =>
			removeWidget(campaignId, widget.id, logger.action("widget.remove_confirmed", meta)),
		onSettled: () => void refresh(),
	});
	const name = widgetName(t, widget);
	const forPlayers = WIDGETS[widget.type].hasPlayerControls;
	const error = update.error ?? remove.error;

	return (
		<>
			<PanelHeader widget={widget} />
			{error !== null && <ErrorMessage error={error} />}
			<Checkbox
				isSelected={widget.enabled}
				onChange={(enabled) => update.mutate({ enabled })}
				isDisabled={update.isPending}
			>
				{t("widgets.on")}
			</Checkbox>
			<Checkbox
				isSelected={widget.showOnPlayer}
				onChange={(showOnPlayer) => update.mutate({ showOnPlayer })}
				isDisabled={!forPlayers || update.isPending}
			>
				{t("widgets.showOnPlayer")}
			</Checkbox>
			{!forPlayers && <p className="muted">{t("widgets.noPlayerControls")}</p>}
			<WidgetControls campaignId={campaignId} widget={widget} isDm />
			<ConfirmButton
				title={t("widgets.removeTitle", { name })}
				body={t("widgets.removeBody")}
				confirmLabel={t("widgets.remove")}
				onConfirm={() => remove.mutate()}
				isPending={remove.isPending}
			>
				{t("widgets.removeNamed", { name })}
			</ConfirmButton>
		</>
	);
}

/** The player dashboard (E8.1, E8.4): the widgets the DM gave players, where the DM put them. */
export function PlayerDashboard({ campaignId }: { campaignId: string }) {
	const { t } = useTranslation();
	const dashboard = useQuery(dashboardQuery(campaignId));
	if (dashboard.isPending) return <Loading />;
	if (dashboard.isError)
		return <ErrorMessage error={dashboard.error} onRetry={() => void dashboard.refetch()} />;
	const view = dashboard.data;
	if (view.role !== "player") return null;
	const byId = new Map(view.widgets.map((widget) => [widget.id, widget]));
	return (
		<section className="card">
			<h2>{t("game.playerDashboard")}</h2>
			{view.widgets.length === 0 ? (
				<p className="muted">{t("widgets.nothingYet")}</p>
			) : (
				<DashboardGrid
					ids={view.widgets.map((widget) => widget.id)}
					layout={view.layout}
					editable={false}
					label={t("game.playerDashboard")}
				>
					{(id) => {
						const widget = byId.get(id);
						return widget === undefined ? null : (
							<>
								<PanelHeader widget={widget} />
								<WidgetControls campaignId={campaignId} widget={widget} isDm={false} />
							</>
						);
					}}
				</DashboardGrid>
			)}
		</section>
	);
}

/** A widget's own controls on a dashboard (E9). */
function WidgetControls({
	campaignId,
	widget,
	isDm,
}: {
	campaignId: string;
	widget: { id: string; type: WidgetType; version?: number | undefined; view?: unknown };
	isDm: boolean;
}) {
	const { version } = widget;
	if (widget.type === "room-code")
		return isDm ? <RoomCodeControls campaignId={campaignId} /> : null;
	if (widget.type === "wiki") {
		return (
			<WikiControls
				campaignId={campaignId}
				widgetId={widget.id}
				version={version}
				view={widget.view}
				isDm={isDm}
			/>
		);
	}
	if (widget.type === "party") {
		return (
			<PartyControls
				campaignId={campaignId}
				widgetId={widget.id}
				version={version}
				view={widget.view}
			/>
		);
	}
	return (
		<CombatControls
			campaignId={campaignId}
			widgetId={widget.id}
			version={version}
			view={widget.view}
			isDm={isDm}
		/>
	);
}
