// Apart from components/ManagerDecisions.tsx, so what links to it doesn't load the card's code

/** Asks the app to open a manager's page at this section (components/App.tsx listens; detail: their user ID) */
export const OPEN_DECISIONS_EVENT = 'tangy:open-decisions';
export const decisionsLink = (userId: string) => `?tab=history&manager=${userId}&section=decisions`;
