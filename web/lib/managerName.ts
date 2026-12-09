import { MANAGER_FIRST_NAMES } from '@/lib/data/legacyHistory';

const firstNames = new Map(Object.entries(MANAGER_FIRST_NAMES).map(([k, v]) => [k.toLowerCase(), v]));

/**
 * How the site names a manager (the person, as opposed to their team): their first name, or their
 * Sleeper name when it isn't known. One name everywhere, so nobody has to match "dezdroppedit27"
 * on one tab to "Caleb" on another.
 */
export const managerName = (sleeperName: string): string => firstNames.get(sleeperName.toLowerCase()) ?? sleeperName;

/** A manager under their team's name: their first name, or "@username" when it isn't known */
export const managerLabel = (sleeperName: string): string => {
  const name = managerName(sleeperName);
  return name === sleeperName ? `@${sleeperName}` : name;
};
