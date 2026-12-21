import React from 'react';
import { IconButton, InputAdornment, TextField } from '@mui/material';
import { Visibility, VisibilityOff } from '@mui/icons-material';

/** Password box with a show/hide button. */
export default function PasswordField({ label, value, onChange, autoComplete, toggleLabel = 'toggle password visibility', ...rest }) {
  const [visible, setVisible] = React.useState(false);
  return (
    <TextField label={label} type={visible ? 'text' : 'password'} autoComplete={autoComplete} variant="outlined" fullWidth margin="normal" value={value} onChange={event => onChange(event.target.value)} required
      InputProps={{
        endAdornment: (
          <InputAdornment position="end">
            <IconButton aria-label={toggleLabel} onClick={() => setVisible(current => !current)} edge="end">{visible ? <VisibilityOff /> : <Visibility />}</IconButton>
          </InputAdornment>
        ),
      }}
      {...rest}
    />
  );
}
