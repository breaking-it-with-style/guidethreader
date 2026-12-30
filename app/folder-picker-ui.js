// In the browser: the window where you pick a folder or a program.
import { api, line } from '/companion.js';
import { helper } from '/guide-device.js';

async function viaHelper(path, body) {
  try { return await helper(path, body); } catch (error) {
    if (error.status === 404) throw new Error('Your game helper needs updating for this. Run the newest Install Game Helper.cmd, then try again.');
    if (!error.status) throw new Error('The game helper on this PC did not answer. Check that Settings says Connected, then try again.');
    throw error;
  }
}

const when = time => new Date(time).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });

export function pickFolder({ title, program = false, campaign = null, id = null }) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'folder-picker';
    document.body.append(dialog);
    let done = false, onHelper = false;
    const finish = value => { if (done) return; done = true; dialog.close(); dialog.remove(); resolve(value); };
    const choose = async (value, status) => {
      if (!onHelper) return finish(value);
      try { finish({ ...value, ...await viaHelper('/pick', value) }); } catch (error) { status.textContent = error.message; }
    };
    const button = (parent, text, action) => {
      const item = line(parent, '', 'button');
      item.type = 'button';
      if (typeof text === 'string') item.textContent = text; else text(item);
      item.addEventListener('click', () => action());
      return item;
    };
    line(dialog, title, 'h3');

    if (!program) {
      const recent = line(dialog, '', 'section');
      line(recent, 'Save in the game now (or load and save again), then press I just saved. The folders where files changed in the last 20 minutes are listed.', 'p');
      const status = line(recent, '', 'p');
      status.setAttribute('role', 'status');
      const found = line(recent, '', 'div');
      found.className = 'folder-picker-list';
      const look = button(recent, 'I just saved', async () => {
        look.disabled = true; found.replaceChildren(); status.textContent = 'Looking for files that just changed…';
        try {
          let answer = await api('guide.device.recent', campaign ? { campaign } : id ? { id } : {});
          if (answer.helper) { onHelper = true; answer = await viaHelper('/recent', { folders: answer.extra }); }
          const { folders } = answer;
          status.textContent = folders.length ? 'Pick the folder your save went to:' :
            'No file changed in the last 20 minutes was found. Save in the game and try again, or find the folder below.';
          for (const row of folders) button(found, item => {
            line(item, row.path, 'strong');
            line(item, row.files.join(', ') + ' · ' + when(row.modified), 'small');
          }, () => void choose({ folder: row.path }, status));
        } catch (error) { status.textContent = error.message; }
        look.disabled = false;
      });
      line(dialog, 'Or find the folder yourself:', 'h4');
    } else line(dialog, 'Open the game\'s folder and pick its program. Unzipped games are often in Downloads or a Games folder.', 'p');

    const where = line(dialog, '', 'p');
    where.className = 'folder-picker-where';
    const list = line(dialog, '', 'div');
    list.className = 'folder-picker-list';
    const actions = line(dialog, '', 'p');
    let current = null, parent = null;
    const up = button(actions, 'Up a folder', () => void open(parent));
    const use = button(actions, 'Use this folder', () => void choose({ folder: current }, where));
    use.className = 'primary-action';
    button(actions, 'Cancel', () => finish(null));
    up.hidden = use.hidden = true;
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(null); });

    async function open(path) {
      let view;
      try {
        view = onHelper ? await viaHelper('/browse', { path }) : await api('guide.device.browse', { path });
        if (view.helper) { onHelper = true; view = await viaHelper('/browse', { path }); }
      } catch (error) { where.textContent = error.message; return; }
      current = view.path; parent = view.parent;
      where.textContent = current ?? 'Choose a drive or one of the usual save places.';
      up.hidden = !current; use.hidden = program || !current;
      list.replaceChildren();
      for (const folder of view.folders) button(list, '📁 ' + folder.name, () => void open(folder.path));
      const files = program ? view.files.filter(file => /\.exe$/iu.test(file.name)) : view.files.slice(0, 40);
      for (const file of files) {
        if (program) button(list, item => {
          line(item, file.name.replace(/\.exe$/iu, ''), 'strong');
          line(item, (file.size / 1048576).toFixed(file.size < 10485760 ? 1 : 0) + ' MB', 'small');
        }, () => void choose({ folder: current, file: file.name }, where));
        else line(list, file.name + ' · ' + when(file.modified), 'small');
      }
      if (current && !view.folders.length && !files.length) line(list, program ? 'No programs here.' : 'This folder is empty.', 'small');
    }
    dialog.showModal();
    void open(null);
  });
}
