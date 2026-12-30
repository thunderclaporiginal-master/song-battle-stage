import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@fontsource/bebas-neue/400.css';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/700.css';
import '@fontsource/dm-sans/800.css';
import './styles/base.css';
import './styles/home.css';
import './styles/battle.css';
import './styles/forms.css';
import './styles/pages.css';
import './styles/responsive.css';
import './styles/stage2.css';
import './styles/stage3.css';
import './styles/stage4.css';
import './styles/stage.css';
import './styles/stage5.css';
import './styles/icons.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { AuthProvider } from './auth';
import { initPwa } from './pwa';

initPwa();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
