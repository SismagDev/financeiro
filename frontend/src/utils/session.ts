export const SESSION_CHANGE = "fluxo-session-change";

export function notifyExpiredSession(response: Response) {
    if (response.status === 401) window.dispatchEvent(new Event(SESSION_CHANGE));
}
