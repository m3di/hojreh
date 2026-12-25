-- The carrier collects the price of the delivery from the customer at the door. The shop does not know it, so
-- `delivery_price` is 0 then and the total is without it. The version before this one shows such an order as sent free.
alter table orders add column delivery_collect boolean not null default false;
