import { renderSidebar } from "./layout/sidebar";
import { loginView } from "./screens/login";
import { reportsView } from "./screens/reports";
import { requestsView } from "./screens/requests";
import { newRequestView } from "./screens/newRequests";
import { approvalsView } from "./screens/approvals";
import { auditLogView } from "./screens/auditLog";
import { userRolesView } from "./screens/adminPage";
import { tagsView } from "./screens/tags";

import { currentUser, type UserRole } from "../utils/userDetails";
import {
  requestUpdateEvent,
  submissionUpdateEvent,
  type ReportNotificationKind,
} from "../utils/requestUpdates";

export type Route =
  | "login"
  | "reports"
  | "requests"
  | "new_request"
  | "approvals"
  | "audit_log"
  | "tags"
  | "user_roles";

const screens: Record<Route, (root: HTMLElement, selectionId?: string) => void> = {
  login: loginView,
  reports: reportsView,
  requests: requestsView,
  new_request: newRequestView,
  approvals: approvalsView,
  audit_log: auditLogView,
  tags: tagsView,
  user_roles: userRolesView,
};

let signedIn: boolean | undefined;

export function canAccessRoute(route: Route, role: UserRole | null | undefined) {
  if (route === "login") return true;
  if (role === "admin") return route === "audit_log" || route === "user_roles";

  switch (route) {
    case "user_roles":
      return false;
    case "audit_log":
      return role === "auditor";
    case "approvals":
      return role === "manager" || role === "auditor";
    case "new_request":
    case "tags":
      return role === "manager";
    default:
      return true;
  }
}

export function setSignedIn(loggedIn: boolean) {
  if (signedIn === loggedIn) return;

  signedIn = loggedIn;
  if (!loggedIn) document.getElementById("request-notification")?.remove();
  navigate(loggedIn ? "reports" : "login");
}

export function addReportBackButton(heading: HTMLElement) {
  const back = document.createElement("button");
  back.className = "report-back-button";
  back.type = "button";
  back.textContent = "←";
  back.setAttribute("aria-label", "Back to Reports");
  back.title = "Back to Reports";
  back.addEventListener("click", () => navigate("reports"));
  heading.prepend(back);
}

const reportNotifications = {
  "request-created": {
    event: requestUpdateEvent,
    single: "New report request received.",
    multiple: "You have new report requests.",
    actionLabel: "View requests",
    route: "requests",
  },
  "report-submitted": {
    event: submissionUpdateEvent,
    single: "An employee submitted a report.",
    multiple: "Employees submitted new reports.",
    actionLabel: "View approvals",
    route: "approvals",
  },
} as const;

export function renderReportNotifications(
  kind: ReportNotificationKind,
  count: number,
  hasNew: boolean,
  acknowledge: () => Promise<void>,
) {
  const { event, single, multiple, actionLabel, route } =
    reportNotifications[kind];
  if (hasNew) document.getElementById("content")?.dispatchEvent(new Event(event));
  document.getElementById("request-notification")?.remove();
  if (!count) return;

  const user = currentUser;
  const notification = document.createElement("aside");
  notification.id = "request-notification";
  notification.className = "request-notification";
  notification.innerHTML = `
    <p role="status">${count === 1 ? single : multiple}</p>
    <button class="btn-dark" type="button">${actionLabel}</button>
    <button class="request-notification-dismiss" type="button">Dismiss</button>
  `;
  const [view, dismiss] =
    notification.querySelectorAll<HTMLButtonElement>("button");
  const status = notification.querySelector("[role=status]")!;

  async function markRead(open: boolean) {
    view.disabled = dismiss.disabled = true;
    try {
      await acknowledge();
      notification.remove();
      if (
        open &&
        currentUser === user &&
        !document.getElementById(`${route}-title`)
      ) {
        navigate(route);
      }
    } catch {
      status.textContent = "Could not mark notifications as read. Try again.";
      view.disabled = dismiss.disabled = false;
    }
  }

  view.addEventListener("click", () => void markRead(true));
  dismiss.addEventListener("click", () => void markRead(false));
  document.body.append(notification);
}

export function navigate(route: Route, selectionId?: string) {
  const role = currentUser?.role;

  if (!signedIn) {
    route = "login";
  } else if (!canAccessRoute(route, role)) {
    route = role === "admin" ? "user_roles" : "reports";
    selectionId = undefined;
  }

  const app = document.getElementById("app")!;

  if (route === "login") {
    app.className = "login-layout";
    app.innerHTML = "";
    screens.login(app);
    return;
  }

  app.className = "app-layout";
  app.innerHTML = `<aside id="sidebar"></aside><main id="content"></main>`;

  const activeTab: Route = route === "new_request" ? "reports" : route;
  renderSidebar(app.querySelector("#sidebar")!, activeTab);

  screens[route](app.querySelector("#content")!, selectionId);
}
