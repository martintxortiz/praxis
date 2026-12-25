import { BareMetalServer, Chip, ConnectionSignal, EdgeNode, Flash, Router, SatelliteRadar, type CarbonIconType } from "@carbon/icons-react";
import { ROOT, type TreeItem } from "@/components/tree/tree";

/** PLACEHOLDER DATA: devices are not stored anywhere yet, so this list stands in for them. */
const DEVICES: Record<string, readonly (readonly [name: string, icon: CarbonIconType])[]> = {
  Onboard: [
    ["Compute Node 1", Chip],
    ["Compute Node 2", Chip],
    ["Compute Node 3", Chip],
    ["DAQ Unit 1", EdgeNode],
    ["DAQ Unit 2", EdgeNode],
    ["Power Controller", Flash],
    ["S-Band Transceiver", ConnectionSignal],
  ],
  Ground: [
    ["Ground Station 1", BareMetalServer],
    ["Ground Station 2", BareMetalServer],
    ["Telemetry Dish 1", SatelliteRadar],
    ["Telemetry Dish 2", SatelliteRadar],
    ["Pad Controller", Router],
  ],
};

export const DEVICE_ITEMS: readonly TreeItem[] = Object.entries(DEVICES).flatMap(([group, devices]) => {
  const groupId = `devices:${group}`;
  return [
    { id: groupId, parentId: ROOT, name: group, isGroup: true },
    ...devices.map(([name, icon]) => ({ id: name.toLowerCase().replaceAll(" ", "-"), parentId: groupId, name, icon, isGroup: false })),
  ];
});

export const findDevice = (id: string) => DEVICE_ITEMS.find((item) => item.id === id && !item.isGroup);
