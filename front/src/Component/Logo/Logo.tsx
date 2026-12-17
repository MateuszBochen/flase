import React  from 'react';
import './style.css';

// version of release (FLASE_VERSION of production image, from git tag), empty in development
const version = process.env.REACT_APP_VERSION;

export default () => {
  return (
    <div className="workspace-menu-logo">
      <span className="logo-mark">F</span>
      <span className="logo-name">Flase</span>
      <span className="logo-tagline">database manager{version ? ` v${version}` : ''}</span>
    </div>
  );
}
