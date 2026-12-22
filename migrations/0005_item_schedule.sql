-- Items can come into the cases at a set time and leave again at another
ALTER TABLE items ADD COLUMN available_from TEXT;
ALTER TABLE items ADD COLUMN available_until TEXT;
