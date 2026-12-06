import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import ExploreOffOutlinedIcon from '@mui/icons-material/ExploreOffOutlined';
import { EmptyState } from '../components/ui';

const NotFoundPage = () => (
  <div className="fx-container fx-page">
    <EmptyState icon={<ExploreOffOutlinedIcon />} headingLevel="h1" title="Page not found"
      text="The page you are looking for may have moved or no longer exists. Let us take you somewhere beautiful instead."
      actions={<><RouterLink to="/" className="fx-btn">Go to home</RouterLink><RouterLink to="/shop" className="fx-btn fx-btn--ghost">Browse the shop</RouterLink></>} />
  </div>
);

export default NotFoundPage;
