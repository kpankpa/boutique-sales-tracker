async function request(method, path, body, requestOptions = {}) {
  const options = {
    method,
    cache: 'no-store',
    headers: {},
    signal: requestOptions.signal
  };

  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  const response = await fetch(`/api${path}`, options);
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const failure = new Error(data.error || 'The request could not be completed.');
    failure.code = data.code;
    failure.details = data.details;
    failure.status = response.status;
    throw failure;
  }
  return data;
}

export function apiGet(path, options) {
  return request('GET', path, undefined, options);
}

export function apiPost(path, body, options) {
  return request('POST', path, body, options);
}
