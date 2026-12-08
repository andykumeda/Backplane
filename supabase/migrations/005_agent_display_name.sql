-- Owner updates are restricted by the existing owner_control RLS policy.
GRANT UPDATE (name) ON backplane.agents TO backplane_app;
