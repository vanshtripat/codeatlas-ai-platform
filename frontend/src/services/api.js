const base = (import.meta.env.VITE_API_URL || (import.meta.env.PROD?'/api':'http://localhost:5000')).replace(/\/+$/, '');
export const API_BASE_URL = base.endsWith('/api') ? base : base + '/api';

/**
 * Helper to handle fetch requests and standardize responses and errors.
 */
let permittedToken=null;
export function allowBackup(token){permittedToken=token}
const request = async (endpoint, options = {}) => {
  const url = `${API_BASE_URL}${endpoint}`;
  
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };

  if(permittedToken && headers.Authorization==='Bearer '+permittedToken)
    headers['X-Allow-Groq']='true';
  // Existing callers supply the public account id as a stale-tab guard.
  if(headers.Authorization){
    headers['X-Account']=headers.Authorization.slice(7);
    delete headers.Authorization;
  }
  const timeout=AbortSignal.timeout(endpoint.startsWith('/auth/')?15000:endpoint.endsWith('/analyze')?60000:30000);
  try {
    const response = await fetch(url, {
      ...options,
      credentials:'include',
      signal:options.signal?AbortSignal.any([options.signal,timeout]):timeout,
      headers
    });

    let data;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if(response.status===401 && headers['X-Account'] && endpoint!=='/auth/login')
      window.dispatchEvent(new Event('session-expired'));
    if (!response.ok) {
      const errorMessage = data?.message || `Request failed with status ${response.status}`;
      const error = new Error(errorMessage);
      error.status = response.status;
      error.data = data;
      throw error;
    }

    if(!data)throw new Error('Unexpected server response. Check the API address.');
    return data;
  } catch (error) {
    if (error.name === 'TypeError' && error.message.includes('fetch')) {
      const networkError = new Error('Unable to connect to the server. Please check your backend connection.');
      networkError.isNetworkError = true;
      throw networkError;
    }
    throw error;
  }
};

/**
 * Register a new user
 * @param {Object} userData - { name, email, password }
 */
export const registerUser = async (userData) => {
  return request('/auth/register', {
    method: 'POST',
    body: JSON.stringify(userData)
  });
};

/**
 * Login user with credentials
 * @param {Object} credentials - { email, password }
 */
export const session=signal=>request('/auth/session',{signal});
export const endSession=()=>request('/auth/logout',{method:'POST'});
export const loginUser = async (credentials) => {
  return request('/auth/login', {
    method: 'POST',
    headers:{'X-Account':'browser'},
    body: JSON.stringify(credentials)
  });
};

/**
 * Submit code for review
 * @param {Object} reviewData - { language, sourceCode, focus }
 * @param {string} token - Current account id
 */
export const submitCodeReview = async (reviewData, token) => {
  return request('/reviews', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(reviewData)
  });
};

/**
 * Fetch all code reviews for the authenticated user
 * @param {string} token - Current account id
 */
export const getReviews = async (token,page=1,kind='') => {
  return request('/reviews?'+new URLSearchParams({page,kind}), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
};

/**
 * Fetch a single review by its ID
 * @param {string} id - Review ID
 * @param {string} token - Current account id
 */
export const getReviewById = async (id, token) => {
  return request(`/reviews/${id}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
};

/**
 * Delete a review by its ID
 * @param {string} id - Review ID
 * @param {string} token - Current account id
 */
export const deleteReview = async (id, token) => {
  return request(`/reviews/${id}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
};

/**
 * Trigger Gemini AI analysis for a specific review
 * @param {string} id - Review ID
 * @param {string} token - Current account id
 */
export const analyzeReview = async (id, token) => {
  return request(`/reviews/${id}/analyze`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
};

/**
 * Fetch the current analysis job status for a review (for polling and refresh recovery)
 * @param {string} id - Review ID
 * @param {string} token - Current account id
 */
export const getAnalysisStatus = async (id, token) => {
  return request(`/reviews/${id}/analysis-status`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
};

/**
 * Retrieve dashboard metrics and analytics for authenticated user
 * @param {string} token - Current account id
 */
export const getDashboardStats = async (token) => {
  return request('/reviews/stats', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
};

export function repositoryRequest(token, path, method, body, signal) {
  return request('/repositories' + path, {
    method, body: JSON.stringify(body), signal,
    headers: { Authorization: 'Bearer ' + token }
  });
}
