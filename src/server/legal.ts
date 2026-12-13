/** Days that meeting records are kept after they end. Same variable the worker's retention job uses. Server components only. */
export const retentionDays = () => Number(process.env.RETENTION_DAYS) || 30;
