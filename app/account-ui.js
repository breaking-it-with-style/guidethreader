// In the browser: signing in and making an account on your own PC.
import { api, by } from '/companion.js';

// The sign-in form on somebody's own PC: sign in, or make an account. With no account yet it starts with making one.
function show(creating) {
  const form = by('login');
  form.dataset.creating = String(creating);
  by('account-title').textContent = creating ? 'Create an account' : 'Sign in';
  by('account-again').hidden = !creating;
  by('passphrase-again').required = creating;
  by('passphrase').autocomplete = creating ? 'new-password' : 'current-password';
  by('account-go').textContent = creating ? 'Create my account' : 'Sign in';
  by('account-switch').textContent = creating ? 'I already have one' : 'Create an account';
  const problem = document.getElementById('login-problem');
  if (problem) problem.textContent = '';
}

by('account-switch').addEventListener('click', () => { show(by('login').dataset.creating !== 'true'); by('name').focus(); });
api('bootstrap').then(({ initialized }) => show(!initialized), () => {});
