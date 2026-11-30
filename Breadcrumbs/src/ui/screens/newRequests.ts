import "../../styles/newRequest.css";

export function newRequestView(root: HTMLElement) {
  root.innerHTML = `
<div class="new-request-page">
<h1 class="request-form-title">New Request</h1>
  <div class="new-request-card">
   <form class="request-form" >
      
      
      <label for="submitter-email">Target Email</label>
      <input class="input-box" id="submitter-email" type="email" placeholder="www.placeholder@email.com" />

      <label for="request-description">Request Description</label>
      <input class="input-box" id="request-description" type="text" placeholder="Describe this request." />

      <label for="tags">Tags</label>
      <input class="input-box" id="tags" type="text" placeholder="temporary tags field - this will change when wired up?"/>
      
      <p class="no-submitter-email-error" id="no-submitter-email-error" hidden></p>

      <button class="input-box" type="submit">Submit Request</button>
    </form>
    </div>
  </div>`;
}
//tags need to be wired up, how do we handle autofilled/autocompleted tag selection?
