import { api } from '../api.js';
import { createSharedPoll, useSharedPoll } from './sharedpoll.js';

// /api/alerts/summary, fetched once for the shell, the overview and the
// alerts page together (each still asks for its own interval: 30 s, 30 s, 15 s).
export const alertSummaryStore = createSharedPoll(() => api.alertSummary());

export const useAlertSummary = (ms, enabled = true) => useSharedPoll(alertSummaryStore, ms, enabled);
