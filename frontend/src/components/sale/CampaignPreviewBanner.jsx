import * as React from 'react';
import { Box, Button, Typography } from '@mui/material';
import { useCampaign } from '../../context/CampaignContext';

// Shown only in a private draft preview (admin "Preview" link), or when a
// preview link has expired. Customers never see it.
export default function CampaignPreviewBanner() {
  const { preview, previewError, exitPreview } = useCampaign();
  if (!preview && !previewError) return null;
  return (
    <Box role="status" className="campaign-preview-banner">
      <Typography component="p">
        {preview ? 'Preview of an unpublished campaign draft — customers cannot see this.' : previewError}
      </Typography>
      {preview && <Button size="small" variant="outlined" onClick={exitPreview} className="campaign-preview-banner__exit">Exit preview</Button>}
    </Box>
  );
}
