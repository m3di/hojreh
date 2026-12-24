-- The point of a photo that every crop keeps in view, as {"x": 50, "y": 20} in percent. Null for the middle.
alter table media add column focus jsonb;
