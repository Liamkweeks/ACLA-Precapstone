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
import { requestUpdateEvent, submissionUpdateEvent } from "../utils/requestUpdates";

export type Route =
  | "login"
  | "reports"
  | "requests"
  | "new_request"
  | "approvals"
  | "audit_log"
  | "tags"
  | "user_roles";

const screens: Record<Route, (root: HTMLElement) => void> = {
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

export function showNewRequestNotification() {
  showReportNotification(
    requestUpdateEvent, "New report request received.", "View requests", "requests",
  );
}

export function showNewSubmissionNotification() {
  showReportNotification(
    submissionUpdateEvent, "An employee submitted a report.", "View approvals", "approvals",
  );
}

function showReportNotification(
  event: string,
  message: string,
  actionLabel: string,
  route: "requests" | "approvals",
) {
  document.getElementById("content")?.dispatchEvent(new Event(event));
  if (document.getElementById("request-notification")) return;

  const notification = document.createElement("aside");
  notification.id = "request-notification";
  notification.className = "request-notification";
  notification.innerHTML = `
    <p role="status">${message}</p>
    <button class="btn-dark" type="button" data-view-${route}>${actionLabel}</button>
    <button class="request-notification-dismiss" type="button">Dismiss</button>
  `;
  notification.querySelector(`[data-view-${route}]`)!.addEventListener("click", () => {
    notification.remove();
    if (!document.getElementById(`${route}-title`)) navigate(route);
  });
  notification.querySelector(".request-notification-dismiss")!.addEventListener("click", () => {
    notification.remove();
  });
  document.body.append(notification);
}

export function navigate(route: Route) {
  const role = currentUser?.role;

  if (!signedIn) {
    route = "login";
  } else if (!canAccessRoute(route, role)) {
    route = role === "admin" ? "user_roles" : "reports";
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

  screens[route](app.querySelector("#content")!);
}
