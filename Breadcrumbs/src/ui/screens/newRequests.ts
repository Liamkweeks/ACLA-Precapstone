import '../../styles/newRequest.css';
import { currentUser } from '../../utils/userDetails';
import { supabase } from '../../utils/supabase';

import { loadManagedEmployees } from '../../utils/employees';
import { navigate } from '../router';
import { tagPicker } from '../components/TagPicker';

export function newRequestView(root: HTMLElement) {
  root.innerHTML = `
<div class="new-request-page">
  <div class="new-request-card">
    <button class="request-back-button" id="back-to-reports" type="button">← Back to Reports</button>
    <h1 class="request-form-title">New Request</h1>

    <form class="request-form">
      <label>
        Request title
        <input class="input-box" id="request-title" type="text" required />
      </label>

      <label>
        Description
        <textarea class="input-box" id="request-description" rows="4"
          placeholder="What needs to happen?"></textarea>
      </label>

      <label>
        Assigned employee
        <select class="input-box" id="assigned-employee" required>
  <option value="">Select an employee</option>
</select>
      </label>

      <label>
        Due date (optional)
        <input class="input-box" id="request-due-date" type="date" />
      </label>

      <section aria-label="Request tags" id="request-tags"></section>

     <p id="request-feedback" role="status" hidden></p>      
    <button class="btn-dark" type="submit">Submit request</button>
    </form>
  </div>
</div>
`;

  root
    .querySelector('#back-to-reports')!
    .addEventListener('click', () => navigate('reports'));

  const form = root.querySelector<HTMLFormElement>('.request-form')!;
  const selectedTags = new Set<string>();
  const tagFields = form.querySelector<HTMLElement>('#request-tags')!;
  const picker = tagPicker(tagFields, selectedTags);
  const employeeSelect =
    form.querySelector<HTMLSelectElement>('#assigned-employee')!;
  const feedback =
    form.querySelector<HTMLParagraphElement>('#request-feedback')!;
  const submit = form.querySelector<HTMLButtonElement>(
    'button[type="submit"]',
  )!;

  function showFeedback(message: string) {
    feedback.textContent = message;
    feedback.hidden = false;
  }

  async function populateEmployeeSelect() {
    const { data, error } = await loadManagedEmployees(currentUser!.id);

    if (error) {
      showFeedback(error.message);
      return;
    }

    for (const { user_id, first_name, last_name } of data) {
      const name = [first_name, last_name].filter(Boolean).join(' ');
      employeeSelect.add(new Option(name || user_id, user_id));
    }

    if (data.length === 0) {
      showFeedback('No employees are assigned to you.');
    }
  }

  void populateEmployeeSelect();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    //to stop another submit if it is already in progress
    if (submit.disabled) return;

    const title = form
      .querySelector<HTMLInputElement>('#request-title')!
      .value.trim();
    const description = form
      .querySelector<HTMLTextAreaElement>('#request-description')!
      .value.trim();
    const dueDate =
      form.querySelector<HTMLInputElement>('#request-due-date')!.value;
    const employeeId = employeeSelect.value;
    const tags = [...selectedTags];

    if (!title || !employeeId) {
      showFeedback('Enter a title and select an employee.');
      return;
    }

    submit.disabled = true;
    tagFields.inert = true;
    feedback.hidden = true;

    try {
      let { error } = await supabase.rpc('create_tagged_request', {
        p_title: title,
        p_assigned_to: employeeId,
        p_instructions: description || null,
        p_tags: tags,
        ...(dueDate && { p_due_date: dueDate }),
      });

      if (error?.code === 'PGRST202') {
        if (tags.length > 0) {
          showFeedback(
            dueDate
              ? 'The server could not save tags and a due date together. Ask an administrator to check the request due date migration.'
              : 'The server could not find the tagged request function. Ask an administrator to check the shared report tags setup.',
          );
          return;
        }
        ({ error } = await supabase.from('request').insert({
          report_title: title,
          assigned_to: employeeId,
          instructions: description || null,
          ...(dueDate && { due_at: `${dueDate}T00:00:00Z` }),
        }));
      }
      if (error) {
        showFeedback(error.message);
        return;
      }

      form.reset();
      picker.reset();
      showFeedback('Request sent.');
    } catch {
      showFeedback('Could not send request.');
    } finally {
      submit.disabled = false;
      tagFields.inert = false;
    }
  });
}
