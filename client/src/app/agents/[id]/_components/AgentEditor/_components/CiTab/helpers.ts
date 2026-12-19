import type { CiInstallation } from "@devdigest/shared";

/** Only installations whose workflow is live count (pending and "PR closed" do not, AC-139). */
export const activeCount = (items: readonly CiInstallation[]): number => items.filter((i) => i.state === "active").length;

export const outdatedItems = (items: readonly CiInstallation[]): CiInstallation[] => items.filter((i) => i.outdated);

export const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
