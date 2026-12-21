import React, { useEffect, useState } from 'react';
import { Autocomplete, Grid, TextField } from '@mui/material';
import { apiClient } from '../services/apiClient';

/** Name, phone, address and city of one delivery address. */
export default function AddressFields({ value, onChange }) {
  // Optional city suggestions from the courier city list. Any failure simply
  // means no suggestions — the field stays free text and checkout continues.
  const [cityOptions, setCityOptions] = useState([]);
  useEffect(() => {
    const q = value.city.trim();
    if (q.length < 2) { setCityOptions([]); return undefined; }
    let active = true;
    const timer = setTimeout(() => {
      apiClient.get('track/cities', { params: { q }, timeout: 4000 })
        .then(({ data }) => { if (active) setCityOptions(Array.isArray(data?.data) ? data.data : []); })
        .catch(() => { if (active) setCityOptions([]); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [value.city]);
  return (
    <Grid container spacing={2}>
      <Grid item xs={12} sm={6}><TextField required fullWidth label="Full name" autoComplete="name" value={value.name} onChange={e => onChange('name', e.target.value)} inputProps={{ maxLength: 100 }} /></Grid>
      <Grid item xs={12} sm={6}><TextField required fullWidth type="tel" label="Phone number" autoComplete="tel" placeholder="03XX XXXXXXX" value={value.phone} onChange={e => onChange('phone', e.target.value)} inputProps={{ inputMode: 'tel', maxLength: 20 }} /></Grid>
      <Grid item xs={12}><TextField required fullWidth multiline minRows={3} label="Complete delivery address" helperText="House / street, area and any landmark that helps our rider." autoComplete="street-address" value={value.address} onChange={e => onChange('address', e.target.value)} inputProps={{ maxLength: 500 }} /></Grid>
      <Grid item xs={12}>
        <Autocomplete
          freeSolo
          options={cityOptions}
          filterOptions={options => options}
          inputValue={value.city}
          onInputChange={(_, city) => onChange('city', String(city || '').slice(0, 60))}
          renderInput={params => <TextField {...params} fullWidth label="City" helperText="Helps us book your courier faster." autoComplete="address-level2" />}
        />
      </Grid>
    </Grid>
  );
}
