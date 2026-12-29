/** Every queue the worker reads. `migrate` creates them, because the app login may not. */
export const SELF_CHECK = "self-check";
export const READ_NOTICE = "read-notice";
export const QUEUES = [SELF_CHECK, READ_NOTICE] as const;
