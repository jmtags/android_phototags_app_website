Business gallery device labels
=============================

Apply `supabase/migrations/202612010002_business_device_labels.sql` using the normal database migration process before using device labels. It is also included in `supabase/one_time_supabase_setup.sql` for new installations. This migration creates a separate labels table and service-only function; it does not update existing device, licensing, payment, or gallery records.

In Business portal > Photo gallery, select a device and click **Add device label**. Save a name such as Main Booth or Event Booth. The name appears above the original ID. Use **Edit device label** to rename it, or save a blank label to return to the ID.

Labels are private to each business account and shared across its browsers. Re-pairing a device to a different business does not transfer the former business's label. Labels do not change the device ID used by uploads, pairing, licensing, or auto print. Historical devices can be labeled while their business-owned gallery records remain within retention.

If the labels service is unavailable, the gallery continues to work with device IDs and provides a retry button. No Android update is required.
