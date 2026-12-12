const apiBase = ['localhost', '127.0.0.1'].includes(window.location.hostname)
  ? 'http://localhost:8000'
  : '';
const tokenKey = 'unichat_access_token';

const loginForm = document.querySelector('#login-form');
const registerForm = document.querySelector('#register-form');
const verifyForm = document.querySelector('#verify-form');
const formsView = document.querySelector('#auth-forms');
const signedInView = document.querySelector('#signed-in-view');
const message = document.querySelector('#auth-message');
const title = document.querySelector('#form-title');
const kicker = document.querySelector('#form-kicker');
const copy = document.querySelector('#form-copy');

function showMessage(text, kind = '') {
  message.replaceChildren();
  message.dataset.kind = kind;
  message.textContent = text;
}

async function request(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Something went wrong. Please try again.');
  return payload;
}

function showForm(name) {
  loginForm.hidden = name !== 'login';
  registerForm.hidden = name !== 'register';
  verifyForm.hidden = name !== 'verify';
  formsView.hidden = false;
  signedInView.hidden = true;
  showMessage('');

  if (name === 'register') {
    kicker.firstChild.textContent = 'CAMPUS ACCESS ';
    title.innerHTML = 'MAKE IT<br />OFFICIAL.';
    copy.textContent = 'Use your university email to get started.';
  } else if (name === 'verify') {
    kicker.firstChild.textContent = 'ONE QUICK CHECK ';
    title.innerHTML = 'CHECK YOUR<br />INBOX.';
    copy.textContent = 'Enter the six-digit code to verify your university email.';
  } else {
    kicker.firstChild.textContent = 'CAMPUS ACCESS ';
    title.innerHTML = 'WELCOME<br />BACK.';
    copy.textContent = 'Sign in with your verified university email.';
  }
}

async function showSignedIn(token) {
  const result = await request('/auth/me', { headers: { Authorization: `Bearer ${token}` } });
  localStorage.setItem(tokenKey, token);
  formsView.hidden = true;
  signedInView.hidden = false;
  document.querySelector('#welcome-title').textContent = `HEY, ${result.user.displayName.toUpperCase()}.`;
  showMessage('You’re signed in.', 'success');
}

document.querySelectorAll('[data-show]').forEach((button) => {
  button.addEventListener('click', () => showForm(button.dataset.show));
});

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showMessage('Checking your details…');
  const data = Object.fromEntries(new FormData(loginForm));
  try {
    const result = await request('/auth/login', { method: 'POST', body: JSON.stringify(data) });
    await showSignedIn(result.token);
  } catch (error) {
    showMessage(error.message, 'error');
  }
});

registerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showMessage('Creating your account…');
  const data = Object.fromEntries(new FormData(registerForm));
  try {
    const result = await request('/auth/register', { method: 'POST', body: JSON.stringify(data) });
    document.querySelector('#verify-email').value = data.email;
    registerForm.hidden = true;
    verifyForm.hidden = false;
    kicker.firstChild.textContent = 'ONE QUICK CHECK ';
    title.innerHTML = 'CHECK YOUR<br />INBOX.';
    copy.textContent = 'Enter the six-digit code to verify your university email.';
    if (result.deliveryMode === 'development' && result.verificationCode) {
      showMessage('Local development only: no email was sent. Use this verification code:', 'success');
      const code = document.createElement('span');
      code.className = 'dev-code';
      code.textContent = result.verificationCode;
      message.append(code);
    } else {
      showMessage(result.message || 'Registration started. Check your university inbox.');
    }
  } catch (error) {
    showMessage(error.message, 'error');
  }
});

verifyForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showMessage('Verifying your email…');
  const data = Object.fromEntries(new FormData(verifyForm));
  try {
    const result = await request('/auth/verify-email', { method: 'POST', body: JSON.stringify(data) });
    showForm('login');
    document.querySelector('#login-email').value = data.email;
    showMessage(result.message, 'success');
  } catch (error) {
    showMessage(error.message, 'error');
  }
});

document.querySelector('#logout-button').addEventListener('click', async () => {
  const token = localStorage.getItem(tokenKey);
  try {
    if (token) await request('/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  } catch {
    // Clear the browser session even if the API is temporarily unreachable.
  }
  localStorage.removeItem(tokenKey);
  showForm('login');
  showMessage('You have been logged out.', 'success');
});

const savedToken = localStorage.getItem(tokenKey);
if (savedToken) {
  showSignedIn(savedToken).catch(() => {
    localStorage.removeItem(tokenKey);
    showForm('login');
  });
}
