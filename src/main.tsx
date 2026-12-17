import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

// Set the browser tab identity before React renders. The display has its own title and favicon.
const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');
const isDisplayPage = window.location.pathname.replace(/\/$/, '') === `${BASE_PATH}/display`;
document.title = isDisplayPage ? 'InfoKiosk - Display' : 'InfoKiosk - Admin';
const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
if (favicon) {
  favicon.href = isDisplayPage ? `${BASE_PATH}/favicon-display.svg` : `${BASE_PATH}/favicon-admin.svg`;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
