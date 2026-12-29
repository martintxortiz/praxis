import { lazy, Loading } from "solid-js";
import { openSidePanel } from "@/components/page-frame";

const DetailsPanel = lazy(() => import("./details-panel").then((m) => ({ default: m.DetailsPanel })));

export const openDetails = (id: string, deviceId?: string) =>
  openSidePanel({
    // The device stays lit in its list while one of its channels is open.
    itemIds: deviceId ? [id, deviceId] : [id],
    render: () => (
      <Loading>
        <DetailsPanel id={id} deviceId={deviceId} />
      </Loading>
    ),
  });
