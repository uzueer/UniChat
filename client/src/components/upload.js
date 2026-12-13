const tokenKey = 'unichat_access_token';
const apiBase = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:8000' : '';

export function uploadFormData(path, formData, onProgress, method = 'POST') {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, `${apiBase}${path}`);
    const token = localStorage.getItem(tokenKey);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100)); };
    xhr.onerror = () => reject(new Error('The upload could not reach the server.'));
    xhr.onload = () => {
      let result = {};
      try { result = JSON.parse(xhr.responseText); } catch { /* The API returned no JSON body. */ }
      if (xhr.status === 401) {
        localStorage.removeItem(tokenKey);
        window.location.replace('/auth.html');
      }
      if (xhr.status < 200 || xhr.status >= 300) reject(new Error(result.error || 'Upload failed.'));
      else resolve(result);
    };
    xhr.send(formData);
  });
}
