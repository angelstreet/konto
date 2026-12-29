import { useEffect } from 'react';

// The policy is one static page, readable without signing in. In-app links
// still route here, so send them to it.
export default function Privacy() {
  useEffect(() => {
    window.location.replace(`${import.meta.env.BASE_URL}privacy.html`);
  }, []);
  return null;
}
