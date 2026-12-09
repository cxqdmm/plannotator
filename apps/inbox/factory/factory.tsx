import React from 'react';
import ReactDOM from 'react-dom/client';
import { FactoryApp } from '@plannotator/inbox/factory/FactoryApp';
import './factory.css';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Could not find root element to mount to');

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <FactoryApp />
  </React.StrictMode>,
);
