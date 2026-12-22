-- The database of the Travel fixture (draft, events, jobs, changedocs) written by Open RAP Runtime 0.12.0: scripts/database-snapshot.mjs

CREATE TABLE public.rapt_currency (
    waers character varying(5) NOT NULL,
    isocd character varying(3) DEFAULT ''::character varying NOT NULL,
    altwr character varying(3) DEFAULT '000'::character varying NOT NULL,
    currdec smallint DEFAULT 0 NOT NULL
);

COMMENT ON TABLE public.rapt_currency IS 'Currency codes (I_Currency)';

CREATE VIEW public.i_currency AS
 SELECT waers AS "Currency",
    currdec AS "Decimals",
    isocd AS "CurrencyISOCode",
    altwr AS "AlternativeCurrencyKey"
   FROM public.rapt_currency;

CREATE TABLE public.rapt_currencyt (
    spras character varying(1) NOT NULL,
    waers character varying(5) NOT NULL,
    ktext character varying(15) DEFAULT ''::character varying NOT NULL,
    ltext character varying(40) DEFAULT ''::character varying NOT NULL
);

COMMENT ON TABLE public.rapt_currencyt IS 'Currency texts (I_CurrencyText)';

CREATE VIEW public.i_currencytext AS
 SELECT spras AS "Language",
    waers AS "Currency",
    ltext AS "CurrencyName",
    ktext AS "CurrencyShortName"
   FROM public.rapt_currencyt;

CREATE TABLE public.rapt_abap_user (
    idp_id text NOT NULL,
    abap_name character varying(12) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.rapt_abap_user_seq
    START WITH 9980000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.rapt_application_job (
    job_name text NOT NULL,
    job_count text NOT NULL,
    template_name text NOT NULL,
    catalog_name text NOT NULL,
    class_name text NOT NULL,
    job_text text DEFAULT ''::text NOT NULL,
    parameters jsonb NOT NULL,
    start_at timestamp with time zone NOT NULL,
    period_unit text DEFAULT ''::text NOT NULL,
    period_value integer DEFAULT 0 NOT NULL,
    time_zone text DEFAULT ''::text NOT NULL,
    end_type text DEFAULT ''::text NOT NULL,
    end_iterations integer DEFAULT 0 NOT NULL,
    end_at timestamp with time zone,
    iteration integer DEFAULT 1 NOT NULL,
    status text NOT NULL,
    status_text text DEFAULT ''::text NOT NULL,
    error_text text DEFAULT ''::text NOT NULL,
    job_user text DEFAULT ''::text NOT NULL,
    job_identity jsonb NOT NULL,
    job_language text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone
);

CREATE TABLE public.rapt_change_document (
    objectclas text NOT NULL,
    objectid text NOT NULL,
    changenr text NOT NULL,
    username text DEFAULT ''::text NOT NULL,
    udate date NOT NULL,
    utime time(0) without time zone NOT NULL,
    tcode text DEFAULT ''::text NOT NULL,
    change_ind text DEFAULT ''::text NOT NULL,
    utc boolean DEFAULT false NOT NULL
);

CREATE TABLE public.rapt_change_document_item (
    objectclas text NOT NULL,
    objectid text NOT NULL,
    changenr text NOT NULL,
    item_number integer NOT NULL,
    tabname text NOT NULL,
    tabkey text NOT NULL,
    fname text NOT NULL,
    ftext text DEFAULT ''::text NOT NULL,
    chngind text NOT NULL,
    value_old text DEFAULT ''::text NOT NULL,
    value_new text DEFAULT ''::text NOT NULL
);

CREATE SEQUENCE public.rapt_change_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.rapt_draft_admin (
    "DraftUUID" uuid NOT NULL,
    "CreationDateTime" timestamp(6) with time zone DEFAULT now() NOT NULL,
    "CreatedByUser" character varying(12) DEFAULT ''::character varying NOT NULL,
    "LastChangeDateTime" timestamp(6) with time zone DEFAULT now() NOT NULL,
    "LastChangedByUser" character varying(12) DEFAULT ''::character varying NOT NULL,
    "InProcessByUser" character varying(12) DEFAULT ''::character varying NOT NULL,
    "RootEntity" text DEFAULT ''::text NOT NULL,
    "TotalETag" text
);

CREATE VIEW public.rapt_draft_admin_v AS
 SELECT "DraftUUID",
    (upper("RootEntity"))::character varying(30) AS "DraftEntityType",
    "CreationDateTime",
    "CreatedByUser",
    "LastChangeDateTime",
    "LastChangedByUser",
    ''::character varying(1) AS "DraftAccessType",
    "CreationDateTime" AS "ProcessingStartDateTime",
    (
        CASE
            WHEN ("LastChangeDateTime" > (now() - '00:15:00'::interval)) THEN "InProcessByUser"
            ELSE ''::character varying
        END)::character varying(12) AS "InProcessByUser",
    false AS "DraftIsKeptByUser",
    "LastChangeDateTime" AS "EnqueueStartDateTime",
    ''::character varying(80) AS "CreatedByUserDescription",
    ''::character varying(80) AS "LastChangedByUserDescription",
    (
        CASE
            WHEN ("LastChangeDateTime" > (now() - '00:15:00'::interval)) THEN ''::character varying(80)
            ELSE ''::character varying
        END)::character varying(80) AS "InProcessByUserDescription"
   FROM public.rapt_draft_admin a;

CREATE TABLE public.rapt_draft_message (
    "DraftUUID" uuid NOT NULL,
    "Entity" character varying(40) NOT NULL,
    "Instance" text NOT NULL,
    "Validation" character varying(40) DEFAULT ''::character varying NOT NULL,
    "StateArea" character varying(40) DEFAULT ''::character varying NOT NULL,
    "Position" integer NOT NULL,
    "Message" jsonb NOT NULL
);

CREATE TABLE public.rapt_draft_user (
    "DraftUUID" uuid NOT NULL,
    "UserID" character varying(12) NOT NULL,
    "UserDescription" character varying(80) DEFAULT ''::character varying NOT NULL,
    "UserAccessRole" character varying(1) DEFAULT 'E'::character varying NOT NULL,
    "UserEditingState" character varying(1) DEFAULT 'N'::character varying NOT NULL
);

CREATE VIEW public.rapt_draft_user_vh AS
 SELECT "UserID",
    ''::character varying(80) AS "UserDescription"
   FROM ( SELECT rapt_draft_admin."CreatedByUser" AS "UserID"
           FROM public.rapt_draft_admin
        UNION
         SELECT rapt_draft_admin."LastChangedByUser"
           FROM public.rapt_draft_admin
        UNION
         SELECT rapt_draft_admin."InProcessByUser"
           FROM public.rapt_draft_admin) d
  WHERE (("UserID")::text <> ''::text);

CREATE TABLE public.rapt_event (
    event_id text NOT NULL,
    bdef text NOT NULL,
    entity text NOT NULL,
    event text NOT NULL,
    event_key jsonb NOT NULL,
    payload jsonb NOT NULL,
    state text NOT NULL,
    delivery text DEFAULT ''::text NOT NULL,
    error_text text DEFAULT ''::text NOT NULL,
    event_user text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone
);

CREATE TABLE public.rapt_identity_client (
    client_id text NOT NULL,
    client_name text,
    redirect_uris text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    client_secret_sha256 text
);

CREATE TABLE public.rapt_identity_key (
    kid text NOT NULL,
    private_jwk text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.rapt_identity_refresh (
    token_sha256 text NOT NULL,
    client_id text NOT NULL,
    user_id text NOT NULL,
    scope text NOT NULL,
    audience text,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.rapt_identity_user (
    user_id text NOT NULL,
    password_hash text,
    name text,
    email text,
    roles text DEFAULT '[]'::text NOT NULL,
    attributes text DEFAULT '{}'::text NOT NULL,
    time_zone text,
    locked boolean DEFAULT false NOT NULL,
    must_change_password boolean DEFAULT false NOT NULL,
    failed_logins integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_login timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.rapt_ui_variant (
    user_id text NOT NULL,
    page text NOT NULL,
    data text NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.zrt_booking (
    booking_uuid uuid NOT NULL,
    parent_uuid uuid,
    booking_id character varying(4) DEFAULT '0000'::character varying NOT NULL,
    booking_date date,
    carrier_id character varying(3) DEFAULT ''::character varying NOT NULL,
    connection_id character varying(4) DEFAULT '0000'::character varying NOT NULL,
    flight_date date,
    flight_price numeric(16,2) DEFAULT 0 NOT NULL,
    currency_code character varying(5) DEFAULT ''::character varying NOT NULL,
    booking_status character varying(1) DEFAULT ''::character varying NOT NULL,
    local_last_changed_at timestamp(6) with time zone
);

COMMENT ON TABLE public.zrt_booking IS 'Booking (Open RAP Runtime reference BO)';

CREATE VIEW public.zrt_r_booking AS
 SELECT booking_uuid AS "BookingUUID",
    parent_uuid AS "TravelUUID",
    booking_id AS "BookingID",
    booking_date AS "BookingDate",
    carrier_id AS "CarrierID",
    connection_id AS "ConnectionID",
    flight_date AS "FlightDate",
    flight_price AS "FlightPrice",
    currency_code AS "CurrencyCode",
    booking_status AS "BookingStatus",
    local_last_changed_at AS "LocalLastChangedAt"
   FROM public.zrt_booking;

CREATE VIEW public.zrt_c_booking AS
 SELECT "BookingUUID",
    "TravelUUID",
    "BookingID",
    "BookingDate",
    "CarrierID",
    "ConnectionID",
    "FlightDate",
    "FlightPrice",
    "CurrencyCode",
    "BookingStatus",
    "LocalLastChangedAt"
   FROM public.zrt_r_booking;

CREATE TABLE public.zrt_d_booking (
    "BookingUUID" uuid NOT NULL,
    "TravelUUID" uuid,
    "BookingID" character varying(4) DEFAULT '0000'::character varying NOT NULL,
    "BookingDate" date,
    "CarrierID" character varying(3) DEFAULT ''::character varying NOT NULL,
    "ConnectionID" character varying(4) DEFAULT '0000'::character varying NOT NULL,
    "FlightDate" date,
    "FlightPrice" numeric(16,2) DEFAULT 0 NOT NULL,
    "CurrencyCode" character varying(5) DEFAULT ''::character varying NOT NULL,
    "BookingStatus" character varying(1) DEFAULT ''::character varying NOT NULL,
    "LocalLastChangedAt" timestamp(6) with time zone,
    "DraftUUID" uuid NOT NULL,
    "HasActiveEntity" boolean DEFAULT false NOT NULL,
    "DraftEntityCreationDateTime" timestamp(6) with time zone DEFAULT now() NOT NULL,
    "DraftEntityLastChangeDateTime" timestamp(6) with time zone DEFAULT now() NOT NULL
);

CREATE VIEW public.zrt_c_booking_all AS
 SELECT a."BookingUUID",
    a."TravelUUID",
    a."BookingID",
    a."BookingDate",
    a."CarrierID",
    a."ConnectionID",
    a."FlightDate",
    a."FlightPrice",
    a."CurrencyCode",
    a."BookingStatus",
    a."LocalLastChangedAt",
    true AS "IsActiveEntity",
    false AS "HasActiveEntity",
    (EXISTS ( SELECT 1
           FROM public.zrt_d_booking d
          WHERE (d."BookingUUID" = a."BookingUUID"))) AS "HasDraftEntity",
    ( SELECT d."DraftUUID"
           FROM public.zrt_d_booking d
          WHERE (d."BookingUUID" = a."BookingUUID")
         LIMIT 1) AS "DraftUUID",
    NULL::timestamp(6) with time zone AS "DraftEntityCreationDateTime",
    NULL::timestamp(6) with time zone AS "DraftEntityLastChangeDateTime"
   FROM public.zrt_c_booking a
UNION ALL
 SELECT d."BookingUUID",
    d."TravelUUID",
    d."BookingID",
    d."BookingDate",
    d."CarrierID",
    d."ConnectionID",
    d."FlightDate",
    d."FlightPrice",
    d."CurrencyCode",
    d."BookingStatus",
    d."LocalLastChangedAt",
    false AS "IsActiveEntity",
    d."HasActiveEntity",
    false AS "HasDraftEntity",
    d."DraftUUID",
    d."DraftEntityCreationDateTime",
    d."DraftEntityLastChangeDateTime"
   FROM public.zrt_d_booking d;

CREATE TABLE public.zrt_travel (
    travel_uuid uuid NOT NULL,
    travel_id character varying(8) DEFAULT '00000000'::character varying NOT NULL,
    agency_id character varying(6) DEFAULT '000000'::character varying NOT NULL,
    customer_id character varying(6) DEFAULT '000000'::character varying NOT NULL,
    begin_date date,
    end_date date,
    booking_fee numeric(16,2) DEFAULT 0 NOT NULL,
    total_price numeric(16,2) DEFAULT 0 NOT NULL,
    currency_code character varying(5) DEFAULT ''::character varying NOT NULL,
    description character varying(256) DEFAULT ''::character varying NOT NULL,
    overall_status character varying(1) DEFAULT ''::character varying NOT NULL,
    created_by character varying(12) DEFAULT ''::character varying NOT NULL,
    created_at timestamp(6) with time zone,
    last_changed_by character varying(12) DEFAULT ''::character varying NOT NULL,
    last_changed_at timestamp(6) with time zone,
    local_last_changed_at timestamp(6) with time zone
);

COMMENT ON TABLE public.zrt_travel IS 'Travel (Open RAP Runtime reference BO)';

CREATE VIEW public.zrt_r_travel AS
 SELECT travel_uuid AS "TravelUUID",
    travel_id AS "TravelID",
    agency_id AS "AgencyID",
    customer_id AS "CustomerID",
    begin_date AS "BeginDate",
    end_date AS "EndDate",
    booking_fee AS "BookingFee",
    total_price AS "TotalPrice",
    currency_code AS "CurrencyCode",
    description AS "Description",
    overall_status AS "OverallStatus",
    created_by AS "CreatedBy",
    created_at AS "CreatedAt",
    last_changed_by AS "LastChangedBy",
    last_changed_at AS "LastChangedAt",
    local_last_changed_at AS "LocalLastChangedAt"
   FROM public.zrt_travel;

CREATE VIEW public.zrt_c_travel AS
 SELECT "TravelUUID",
    "TravelID",
    "AgencyID",
    "CustomerID",
    "BeginDate",
    "EndDate",
    "BookingFee",
    "TotalPrice",
    "CurrencyCode",
    "Description",
    "OverallStatus",
    "CreatedBy",
    "CreatedAt",
    "LastChangedBy",
    "LastChangedAt",
    "LocalLastChangedAt"
   FROM public.zrt_r_travel;

CREATE TABLE public.zrt_d_travel (
    "TravelUUID" uuid NOT NULL,
    "TravelID" character varying(8) DEFAULT '00000000'::character varying NOT NULL,
    "AgencyID" character varying(6) DEFAULT '000000'::character varying NOT NULL,
    "CustomerID" character varying(6) DEFAULT '000000'::character varying NOT NULL,
    "BeginDate" date,
    "EndDate" date,
    "BookingFee" numeric(16,2) DEFAULT 0 NOT NULL,
    "TotalPrice" numeric(16,2) DEFAULT 0 NOT NULL,
    "CurrencyCode" character varying(5) DEFAULT ''::character varying NOT NULL,
    "Description" character varying(256) DEFAULT ''::character varying NOT NULL,
    "OverallStatus" character varying(1) DEFAULT ''::character varying NOT NULL,
    "CreatedBy" character varying(12) DEFAULT ''::character varying NOT NULL,
    "CreatedAt" timestamp(6) with time zone,
    "LastChangedBy" character varying(12) DEFAULT ''::character varying NOT NULL,
    "LastChangedAt" timestamp(6) with time zone,
    "LocalLastChangedAt" timestamp(6) with time zone,
    "DraftUUID" uuid NOT NULL,
    "HasActiveEntity" boolean DEFAULT false NOT NULL,
    "DraftEntityCreationDateTime" timestamp(6) with time zone DEFAULT now() NOT NULL,
    "DraftEntityLastChangeDateTime" timestamp(6) with time zone DEFAULT now() NOT NULL
);

CREATE VIEW public.zrt_c_travel_all AS
 SELECT a."TravelUUID",
    a."TravelID",
    a."AgencyID",
    a."CustomerID",
    a."BeginDate",
    a."EndDate",
    a."BookingFee",
    a."TotalPrice",
    a."CurrencyCode",
    a."Description",
    a."OverallStatus",
    a."CreatedBy",
    a."CreatedAt",
    a."LastChangedBy",
    a."LastChangedAt",
    a."LocalLastChangedAt",
    true AS "IsActiveEntity",
    false AS "HasActiveEntity",
    (EXISTS ( SELECT 1
           FROM public.zrt_d_travel d
          WHERE (d."TravelUUID" = a."TravelUUID"))) AS "HasDraftEntity",
    ( SELECT d."DraftUUID"
           FROM public.zrt_d_travel d
          WHERE (d."TravelUUID" = a."TravelUUID")
         LIMIT 1) AS "DraftUUID",
    NULL::timestamp(6) with time zone AS "DraftEntityCreationDateTime",
    NULL::timestamp(6) with time zone AS "DraftEntityLastChangeDateTime"
   FROM public.zrt_c_travel a
UNION ALL
 SELECT d."TravelUUID",
    d."TravelID",
    d."AgencyID",
    d."CustomerID",
    d."BeginDate",
    d."EndDate",
    d."BookingFee",
    d."TotalPrice",
    d."CurrencyCode",
    d."Description",
    d."OverallStatus",
    d."CreatedBy",
    d."CreatedAt",
    d."LastChangedBy",
    d."LastChangedAt",
    d."LocalLastChangedAt",
    false AS "IsActiveEntity",
    d."HasActiveEntity",
    false AS "HasDraftEntity",
    d."DraftUUID",
    d."DraftEntityCreationDateTime",
    d."DraftEntityLastChangeDateTime"
   FROM public.zrt_d_travel d;

INSERT INTO public.rapt_abap_user VALUES ('first.user@example.com', 'CB9980000001', '2026-12-22 10:20:02.507464+00');

INSERT INTO public.rapt_application_job VALUES ('48CB93D799304812A19A3641F4421E2E', '12880532', 'ZRT_TRAVEL_JOB_T', 'ZRT_TRAVEL_JOB', 'ZCL_RT_TRAVEL_JOB', 'Accepted travels', '[{"low": "00000450", "high": "00000459", "name": "S_ID", "sign": "I", "option": "BT"}, {"low": "Accepted", "high": "", "name": "P_TEXT", "sign": "I", "option": "EQ"}]', '2026-12-22 10:21:02+00', 'MI', 1, '', 'NUM', 2, NULL, 2, 'S', 'Scheduled', '', 'CB9980000001', '{"id": "first.user@example.com", "roles": ["travel_manager"], "abapName": "CB9980000001", "authenticatedBy": "development"}', '*', '2026-12-22 10:20:02.811307+00', NULL, NULL);
INSERT INTO public.rapt_application_job VALUES ('48CB93D799304812A19A3641F4421E2E', '82823793', 'ZRT_TRAVEL_JOB_T', 'ZRT_TRAVEL_JOB', 'ZCL_RT_TRAVEL_JOB', 'Accepted travels', '[{"low": "00000450", "high": "00000459", "name": "S_ID", "sign": "I", "option": "BT"}, {"low": "Accepted", "high": "", "name": "P_TEXT", "sign": "I", "option": "EQ"}]', '2026-12-22 10:20:02+00', 'MI', 1, '', 'NUM', 2, NULL, 1, 'F', 'Finished', '', 'CB9980000001', '{"id": "first.user@example.com", "roles": ["travel_manager"], "abapName": "CB9980000001", "authenticatedBy": "development"}', '*', '2026-12-22 10:20:02.799163+00', '2026-12-22 10:20:02.810419+00', '2026-12-22 10:20:02.823544+00');
INSERT INTO public.rapt_application_job VALUES ('4EDAD0B5FA754D0A8A51115E14C7DC89', '14952724', 'ZRT_TRAVEL_LEGACY_T', 'ZRT_TRAVEL_LEGACY', 'ZCL_RT_TRAVEL_LEGACY_JOB', 'Travel job template', '[]', '2026-12-22 10:20:02+00', '', 0, '', '', 0, NULL, 1, 'A', 'Failed', 'CX_APJ_RT_CONTENT: An exception was raised', 'CB9980000001', '{"id": "first.user@example.com", "roles": ["travel_manager"], "abapName": "CB9980000001", "authenticatedBy": "development"}', '*', '2026-12-22 10:20:02.799163+00', '2026-12-22 10:20:02.824923+00', '2026-12-22 10:20:02.830655+00');

INSERT INTO public.rapt_change_document VALUES ('ZRT_TRAVEL_CD', '77A1390F85454D209C7486BDB85EC4D5', '0000000001', 'CB9980000001', '2026-12-22', '10:20:02', '', 'I', false);
INSERT INTO public.rapt_change_document VALUES ('ZRT_TRAVEL_CD', '77A1390F85454D209C7486BDB85EC4D5', '0000000002', 'CB9980000001', '2026-12-22', '10:20:02', '', 'U', false);
INSERT INTO public.rapt_change_document VALUES ('ZRT_TRAVEL_CD', '847D9E336DD9470581FA87CAC5CF7196', '0000000003', 'CB9980000001', '2026-12-22', '10:20:02', '', 'I', false);
INSERT INTO public.rapt_change_document VALUES ('ZRT_TRAVEL_CD', '847D9E336DD9470581FA87CAC5CF7196', '0000000004', 'CB9980000001', '2026-12-22', '10:20:02', '', 'U', false);
INSERT INTO public.rapt_change_document VALUES ('ZRT_TRAVEL_CD', '77A1390F85454D209C7486BDB85EC4D5', '0000000005', 'CB9980000001', '2026-12-22', '10:20:02', '', 'U', false);
INSERT INTO public.rapt_change_document VALUES ('ZRT_TRAVEL_CD', '847D9E336DD9470581FA87CAC5CF7196', '0000000006', 'CB9980000001', '2026-12-22', '10:20:02', '', 'U', false);

INSERT INTO public.rapt_change_document_item VALUES ('ZRT_TRAVEL_CD', '77A1390F85454D209C7486BDB85EC4D5', '0000000001', 1, 'ZRT_R_TRAVEL', '77A1390F85454D209C7486BDB85EC4D5', 'KEY', '', 'I', '', '');
INSERT INTO public.rapt_change_document_item VALUES ('ZRT_TRAVEL_CD', '77A1390F85454D209C7486BDB85EC4D5', '0000000001', 2, 'ZRT_R_BOOKING', '8270F181A3FA43DEB027ECB0277CE372', 'KEY', '', 'I', '', '');
INSERT INTO public.rapt_change_document_item VALUES ('ZRT_TRAVEL_CD', '77A1390F85454D209C7486BDB85EC4D5', '0000000002', 1, 'ZRT_R_TRAVEL', '77A1390F85454D209C7486BDB85EC4D5', 'DESCRIPTION', 'Description', 'U', 'First travel', 'Consumed by CB9980000001');
INSERT INTO public.rapt_change_document_item VALUES ('ZRT_TRAVEL_CD', '847D9E336DD9470581FA87CAC5CF7196', '0000000003', 1, 'ZRT_R_TRAVEL', '847D9E336DD9470581FA87CAC5CF7196', 'KEY', '', 'I', '', '');
INSERT INTO public.rapt_change_document_item VALUES ('ZRT_TRAVEL_CD', '847D9E336DD9470581FA87CAC5CF7196', '0000000003', 2, 'ZRT_R_BOOKING', '3811C8DC3C424FEC8544D31CB9BD0F68', 'KEY', '', 'I', '', '');
INSERT INTO public.rapt_change_document_item VALUES ('ZRT_TRAVEL_CD', '847D9E336DD9470581FA87CAC5CF7196', '0000000004', 1, 'ZRT_R_TRAVEL', '847D9E336DD9470581FA87CAC5CF7196', 'DESCRIPTION', 'Description', 'U', 'Second travel', 'Consumed by CB9980000001');
INSERT INTO public.rapt_change_document_item VALUES ('ZRT_TRAVEL_CD', '77A1390F85454D209C7486BDB85EC4D5', '0000000005', 1, 'ZRT_R_TRAVEL', '77A1390F85454D209C7486BDB85EC4D5', 'DESCRIPTION', 'Description', 'U', 'Consumed by CB9980000001', 'Saved by 0.12.0');
INSERT INTO public.rapt_change_document_item VALUES ('ZRT_TRAVEL_CD', '847D9E336DD9470581FA87CAC5CF7196', '0000000006', 1, 'ZRT_R_TRAVEL', '847D9E336DD9470581FA87CAC5CF7196', 'OVERALLSTATUS', 'Status', 'U', 'O', 'A');

INSERT INTO public.rapt_currency VALUES ('AED', 'AED', '000', 2);
INSERT INTO public.rapt_currency VALUES ('AFN', 'AFN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('ALL', 'ALL', '000', 2);
INSERT INTO public.rapt_currency VALUES ('AMD', 'AMD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('ANG', 'ANG', '000', 2);
INSERT INTO public.rapt_currency VALUES ('AOA', 'AOA', '000', 2);
INSERT INTO public.rapt_currency VALUES ('ARS', 'ARS', '000', 2);
INSERT INTO public.rapt_currency VALUES ('AUD', 'AUD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('AWG', 'AWG', '000', 2);
INSERT INTO public.rapt_currency VALUES ('AZN', 'AZN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BAM', 'BAM', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BBD', 'BBD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BDT', 'BDT', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BGN', 'BGN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BHD', 'BHD', '000', 3);
INSERT INTO public.rapt_currency VALUES ('BIF', 'BIF', '000', 0);
INSERT INTO public.rapt_currency VALUES ('BMD', 'BMD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BND', 'BND', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BOB', 'BOB', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BRL', 'BRL', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BSD', 'BSD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BTN', 'BTN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BWP', 'BWP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BYN', 'BYN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('BZD', 'BZD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('CAD', 'CAD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('CDF', 'CDF', '000', 2);
INSERT INTO public.rapt_currency VALUES ('CHF', 'CHF', '000', 2);
INSERT INTO public.rapt_currency VALUES ('CLP', 'CLP', '000', 0);
INSERT INTO public.rapt_currency VALUES ('CNY', 'CNY', '000', 2);
INSERT INTO public.rapt_currency VALUES ('COP', 'COP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('CRC', 'CRC', '000', 2);
INSERT INTO public.rapt_currency VALUES ('CUP', 'CUP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('CVE', 'CVE', '000', 2);
INSERT INTO public.rapt_currency VALUES ('CZK', 'CZK', '000', 2);
INSERT INTO public.rapt_currency VALUES ('DJF', 'DJF', '000', 0);
INSERT INTO public.rapt_currency VALUES ('DKK', 'DKK', '000', 2);
INSERT INTO public.rapt_currency VALUES ('DOP', 'DOP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('DZD', 'DZD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('EGP', 'EGP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('ERN', 'ERN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('ETB', 'ETB', '000', 2);
INSERT INTO public.rapt_currency VALUES ('EUR', 'EUR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('FJD', 'FJD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('FKP', 'FKP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('GBP', 'GBP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('GEL', 'GEL', '000', 2);
INSERT INTO public.rapt_currency VALUES ('GHS', 'GHS', '000', 2);
INSERT INTO public.rapt_currency VALUES ('GIP', 'GIP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('GMD', 'GMD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('GNF', 'GNF', '000', 0);
INSERT INTO public.rapt_currency VALUES ('GTQ', 'GTQ', '000', 2);
INSERT INTO public.rapt_currency VALUES ('GYD', 'GYD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('HKD', 'HKD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('HNL', 'HNL', '000', 2);
INSERT INTO public.rapt_currency VALUES ('HTG', 'HTG', '000', 2);
INSERT INTO public.rapt_currency VALUES ('HUF', 'HUF', '000', 2);
INSERT INTO public.rapt_currency VALUES ('IDR', 'IDR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('ILS', 'ILS', '000', 2);
INSERT INTO public.rapt_currency VALUES ('INR', 'INR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('IQD', 'IQD', '000', 3);
INSERT INTO public.rapt_currency VALUES ('IRR', 'IRR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('ISK', 'ISK', '000', 0);
INSERT INTO public.rapt_currency VALUES ('JMD', 'JMD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('JOD', 'JOD', '000', 3);
INSERT INTO public.rapt_currency VALUES ('JPY', 'JPY', '000', 0);
INSERT INTO public.rapt_currency VALUES ('KES', 'KES', '000', 2);
INSERT INTO public.rapt_currency VALUES ('KGS', 'KGS', '000', 2);
INSERT INTO public.rapt_currency VALUES ('KHR', 'KHR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('KMF', 'KMF', '000', 0);
INSERT INTO public.rapt_currency VALUES ('KPW', 'KPW', '000', 2);
INSERT INTO public.rapt_currency VALUES ('KRW', 'KRW', '000', 0);
INSERT INTO public.rapt_currency VALUES ('KWD', 'KWD', '000', 3);
INSERT INTO public.rapt_currency VALUES ('KYD', 'KYD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('KZT', 'KZT', '000', 2);
INSERT INTO public.rapt_currency VALUES ('LAK', 'LAK', '000', 2);
INSERT INTO public.rapt_currency VALUES ('LBP', 'LBP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('LKR', 'LKR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('LRD', 'LRD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('LSL', 'LSL', '000', 2);
INSERT INTO public.rapt_currency VALUES ('LYD', 'LYD', '000', 3);
INSERT INTO public.rapt_currency VALUES ('MAD', 'MAD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MDL', 'MDL', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MGA', 'MGA', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MKD', 'MKD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MMK', 'MMK', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MNT', 'MNT', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MOP', 'MOP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MRU', 'MRU', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MUR', 'MUR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MVR', 'MVR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MWK', 'MWK', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MXN', 'MXN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MYR', 'MYR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('MZN', 'MZN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('NAD', 'NAD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('NGN', 'NGN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('NIO', 'NIO', '000', 2);
INSERT INTO public.rapt_currency VALUES ('NOK', 'NOK', '000', 2);
INSERT INTO public.rapt_currency VALUES ('NPR', 'NPR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('NZD', 'NZD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('OMR', 'OMR', '000', 3);
INSERT INTO public.rapt_currency VALUES ('PAB', 'PAB', '000', 2);
INSERT INTO public.rapt_currency VALUES ('PEN', 'PEN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('PGK', 'PGK', '000', 2);
INSERT INTO public.rapt_currency VALUES ('PHP', 'PHP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('PKR', 'PKR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('PLN', 'PLN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('PYG', 'PYG', '000', 0);
INSERT INTO public.rapt_currency VALUES ('QAR', 'QAR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('RON', 'RON', '000', 2);
INSERT INTO public.rapt_currency VALUES ('RSD', 'RSD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('RUB', 'RUB', '000', 2);
INSERT INTO public.rapt_currency VALUES ('RWF', 'RWF', '000', 0);
INSERT INTO public.rapt_currency VALUES ('SAR', 'SAR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SBD', 'SBD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SCR', 'SCR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SDG', 'SDG', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SEK', 'SEK', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SGD', 'SGD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SHP', 'SHP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SLE', 'SLE', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SOS', 'SOS', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SRD', 'SRD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SSP', 'SSP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('STN', 'STN', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SVC', 'SVC', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SYP', 'SYP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('SZL', 'SZL', '000', 2);
INSERT INTO public.rapt_currency VALUES ('THB', 'THB', '000', 2);
INSERT INTO public.rapt_currency VALUES ('TJS', 'TJS', '000', 2);
INSERT INTO public.rapt_currency VALUES ('TMT', 'TMT', '000', 2);
INSERT INTO public.rapt_currency VALUES ('TND', 'TND', '000', 3);
INSERT INTO public.rapt_currency VALUES ('TOP', 'TOP', '000', 2);
INSERT INTO public.rapt_currency VALUES ('TRY', 'TRY', '000', 2);
INSERT INTO public.rapt_currency VALUES ('TTD', 'TTD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('TWD', 'TWD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('TZS', 'TZS', '000', 2);
INSERT INTO public.rapt_currency VALUES ('UAH', 'UAH', '000', 2);
INSERT INTO public.rapt_currency VALUES ('UGX', 'UGX', '000', 0);
INSERT INTO public.rapt_currency VALUES ('USD', 'USD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('UYU', 'UYU', '000', 2);
INSERT INTO public.rapt_currency VALUES ('UZS', 'UZS', '000', 2);
INSERT INTO public.rapt_currency VALUES ('VES', 'VES', '000', 2);
INSERT INTO public.rapt_currency VALUES ('VND', 'VND', '000', 0);
INSERT INTO public.rapt_currency VALUES ('VUV', 'VUV', '000', 0);
INSERT INTO public.rapt_currency VALUES ('WST', 'WST', '000', 2);
INSERT INTO public.rapt_currency VALUES ('XAF', 'XAF', '000', 0);
INSERT INTO public.rapt_currency VALUES ('XCD', 'XCD', '000', 2);
INSERT INTO public.rapt_currency VALUES ('XOF', 'XOF', '000', 0);
INSERT INTO public.rapt_currency VALUES ('XPF', 'XPF', '000', 0);
INSERT INTO public.rapt_currency VALUES ('YER', 'YER', '000', 2);
INSERT INTO public.rapt_currency VALUES ('ZAR', 'ZAR', '000', 2);
INSERT INTO public.rapt_currency VALUES ('ZMW', 'ZMW', '000', 2);
INSERT INTO public.rapt_currency VALUES ('ZWG', 'ZWG', '000', 2);

INSERT INTO public.rapt_currencyt VALUES ('E', 'AED', 'UAE Dirham', 'UAE Dirham');
INSERT INTO public.rapt_currencyt VALUES ('E', 'AFN', 'Afghani', 'Afghani');
INSERT INTO public.rapt_currencyt VALUES ('E', 'ALL', 'Lek', 'Lek');
INSERT INTO public.rapt_currencyt VALUES ('E', 'AMD', 'Armenian Dram', 'Armenian Dram');
INSERT INTO public.rapt_currencyt VALUES ('E', 'ANG', 'Netherlands Ant', 'Netherlands Antillean Guilder');
INSERT INTO public.rapt_currencyt VALUES ('E', 'AOA', 'Kwanza', 'Kwanza');
INSERT INTO public.rapt_currencyt VALUES ('E', 'ARS', 'Argentine Peso', 'Argentine Peso');
INSERT INTO public.rapt_currencyt VALUES ('E', 'AUD', 'Australian Doll', 'Australian Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'AWG', 'Aruban Florin', 'Aruban Florin');
INSERT INTO public.rapt_currencyt VALUES ('E', 'AZN', 'Azerbaijan Mana', 'Azerbaijan Manat');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BAM', 'Convertible Mar', 'Convertible Mark');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BBD', 'Barbados Dollar', 'Barbados Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BDT', 'Taka', 'Taka');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BGN', 'Bulgarian Lev', 'Bulgarian Lev');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BHD', 'Bahraini Dinar', 'Bahraini Dinar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BIF', 'Burundi Franc', 'Burundi Franc');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BMD', 'Bermudian Dolla', 'Bermudian Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BND', 'Brunei Dollar', 'Brunei Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BOB', 'Boliviano', 'Boliviano');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BRL', 'Brazilian Real', 'Brazilian Real');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BSD', 'Bahamian Dollar', 'Bahamian Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BTN', 'Ngultrum', 'Ngultrum');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BWP', 'Pula', 'Pula');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BYN', 'Belarusian Rubl', 'Belarusian Ruble');
INSERT INTO public.rapt_currencyt VALUES ('E', 'BZD', 'Belize Dollar', 'Belize Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'CAD', 'Canadian Dollar', 'Canadian Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'CDF', 'Congolese Franc', 'Congolese Franc');
INSERT INTO public.rapt_currencyt VALUES ('E', 'CHF', 'Swiss Franc', 'Swiss Franc');
INSERT INTO public.rapt_currencyt VALUES ('E', 'CLP', 'Chilean Peso', 'Chilean Peso');
INSERT INTO public.rapt_currencyt VALUES ('E', 'CNY', 'Yuan Renminbi', 'Yuan Renminbi');
INSERT INTO public.rapt_currencyt VALUES ('E', 'COP', 'Colombian Peso', 'Colombian Peso');
INSERT INTO public.rapt_currencyt VALUES ('E', 'CRC', 'Costa Rican Col', 'Costa Rican Colon');
INSERT INTO public.rapt_currencyt VALUES ('E', 'CUP', 'Cuban Peso', 'Cuban Peso');
INSERT INTO public.rapt_currencyt VALUES ('E', 'CVE', 'Cabo Verde Escu', 'Cabo Verde Escudo');
INSERT INTO public.rapt_currencyt VALUES ('E', 'CZK', 'Czech Koruna', 'Czech Koruna');
INSERT INTO public.rapt_currencyt VALUES ('E', 'DJF', 'Djibouti Franc', 'Djibouti Franc');
INSERT INTO public.rapt_currencyt VALUES ('E', 'DKK', 'Danish Krone', 'Danish Krone');
INSERT INTO public.rapt_currencyt VALUES ('E', 'DOP', 'Dominican Peso', 'Dominican Peso');
INSERT INTO public.rapt_currencyt VALUES ('E', 'DZD', 'Algerian Dinar', 'Algerian Dinar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'EGP', 'Egyptian Pound', 'Egyptian Pound');
INSERT INTO public.rapt_currencyt VALUES ('E', 'ERN', 'Nakfa', 'Nakfa');
INSERT INTO public.rapt_currencyt VALUES ('E', 'ETB', 'Ethiopian Birr', 'Ethiopian Birr');
INSERT INTO public.rapt_currencyt VALUES ('E', 'EUR', 'Euro', 'Euro');
INSERT INTO public.rapt_currencyt VALUES ('E', 'FJD', 'Fiji Dollar', 'Fiji Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'FKP', 'Falkland Island', 'Falkland Islands Pound');
INSERT INTO public.rapt_currencyt VALUES ('E', 'GBP', 'Pound Sterling', 'Pound Sterling');
INSERT INTO public.rapt_currencyt VALUES ('E', 'GEL', 'Lari', 'Lari');
INSERT INTO public.rapt_currencyt VALUES ('E', 'GHS', 'Ghana Cedi', 'Ghana Cedi');
INSERT INTO public.rapt_currencyt VALUES ('E', 'GIP', 'Gibraltar Pound', 'Gibraltar Pound');
INSERT INTO public.rapt_currencyt VALUES ('E', 'GMD', 'Dalasi', 'Dalasi');
INSERT INTO public.rapt_currencyt VALUES ('E', 'GNF', 'Guinean Franc', 'Guinean Franc');
INSERT INTO public.rapt_currencyt VALUES ('E', 'GTQ', 'Quetzal', 'Quetzal');
INSERT INTO public.rapt_currencyt VALUES ('E', 'GYD', 'Guyana Dollar', 'Guyana Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'HKD', 'Hong Kong Dolla', 'Hong Kong Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'HNL', 'Lempira', 'Lempira');
INSERT INTO public.rapt_currencyt VALUES ('E', 'HTG', 'Gourde', 'Gourde');
INSERT INTO public.rapt_currencyt VALUES ('E', 'HUF', 'Forint', 'Forint');
INSERT INTO public.rapt_currencyt VALUES ('E', 'IDR', 'Rupiah', 'Rupiah');
INSERT INTO public.rapt_currencyt VALUES ('E', 'ILS', 'New Israeli She', 'New Israeli Sheqel');
INSERT INTO public.rapt_currencyt VALUES ('E', 'INR', 'Indian Rupee', 'Indian Rupee');
INSERT INTO public.rapt_currencyt VALUES ('E', 'IQD', 'Iraqi Dinar', 'Iraqi Dinar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'IRR', 'Iranian Rial', 'Iranian Rial');
INSERT INTO public.rapt_currencyt VALUES ('E', 'ISK', 'Iceland Krona', 'Iceland Krona');
INSERT INTO public.rapt_currencyt VALUES ('E', 'JMD', 'Jamaican Dollar', 'Jamaican Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'JOD', 'Jordanian Dinar', 'Jordanian Dinar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'JPY', 'Yen', 'Yen');
INSERT INTO public.rapt_currencyt VALUES ('E', 'KES', 'Kenyan Shilling', 'Kenyan Shilling');
INSERT INTO public.rapt_currencyt VALUES ('E', 'KGS', 'Som', 'Som');
INSERT INTO public.rapt_currencyt VALUES ('E', 'KHR', 'Riel', 'Riel');
INSERT INTO public.rapt_currencyt VALUES ('E', 'KMF', 'Comorian Franc', 'Comorian Franc');
INSERT INTO public.rapt_currencyt VALUES ('E', 'KPW', 'North Korean Wo', 'North Korean Won');
INSERT INTO public.rapt_currencyt VALUES ('E', 'KRW', 'Won', 'Won');
INSERT INTO public.rapt_currencyt VALUES ('E', 'KWD', 'Kuwaiti Dinar', 'Kuwaiti Dinar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'KYD', 'Cayman Islands ', 'Cayman Islands Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'KZT', 'Tenge', 'Tenge');
INSERT INTO public.rapt_currencyt VALUES ('E', 'LAK', 'Lao Kip', 'Lao Kip');
INSERT INTO public.rapt_currencyt VALUES ('E', 'LBP', 'Lebanese Pound', 'Lebanese Pound');
INSERT INTO public.rapt_currencyt VALUES ('E', 'LKR', 'Sri Lanka Rupee', 'Sri Lanka Rupee');
INSERT INTO public.rapt_currencyt VALUES ('E', 'LRD', 'Liberian Dollar', 'Liberian Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'LSL', 'Loti', 'Loti');
INSERT INTO public.rapt_currencyt VALUES ('E', 'LYD', 'Libyan Dinar', 'Libyan Dinar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MAD', 'Moroccan Dirham', 'Moroccan Dirham');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MDL', 'Moldovan Leu', 'Moldovan Leu');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MGA', 'Malagasy Ariary', 'Malagasy Ariary');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MKD', 'Denar', 'Denar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MMK', 'Kyat', 'Kyat');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MNT', 'Tugrik', 'Tugrik');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MOP', 'Pataca', 'Pataca');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MRU', 'Ouguiya', 'Ouguiya');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MUR', 'Mauritius Rupee', 'Mauritius Rupee');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MVR', 'Rufiyaa', 'Rufiyaa');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MWK', 'Malawi Kwacha', 'Malawi Kwacha');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MXN', 'Mexican Peso', 'Mexican Peso');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MYR', 'Malaysian Ringg', 'Malaysian Ringgit');
INSERT INTO public.rapt_currencyt VALUES ('E', 'MZN', 'Mozambique Meti', 'Mozambique Metical');
INSERT INTO public.rapt_currencyt VALUES ('E', 'NAD', 'Namibia Dollar', 'Namibia Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'NGN', 'Naira', 'Naira');
INSERT INTO public.rapt_currencyt VALUES ('E', 'NIO', 'Cordoba Oro', 'Cordoba Oro');
INSERT INTO public.rapt_currencyt VALUES ('E', 'NOK', 'Norwegian Krone', 'Norwegian Krone');
INSERT INTO public.rapt_currencyt VALUES ('E', 'NPR', 'Nepalese Rupee', 'Nepalese Rupee');
INSERT INTO public.rapt_currencyt VALUES ('E', 'NZD', 'New Zealand Dol', 'New Zealand Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'OMR', 'Rial Omani', 'Rial Omani');
INSERT INTO public.rapt_currencyt VALUES ('E', 'PAB', 'Balboa', 'Balboa');
INSERT INTO public.rapt_currencyt VALUES ('E', 'PEN', 'Sol', 'Sol');
INSERT INTO public.rapt_currencyt VALUES ('E', 'PGK', 'Kina', 'Kina');
INSERT INTO public.rapt_currencyt VALUES ('E', 'PHP', 'Philippine Peso', 'Philippine Peso');
INSERT INTO public.rapt_currencyt VALUES ('E', 'PKR', 'Pakistan Rupee', 'Pakistan Rupee');
INSERT INTO public.rapt_currencyt VALUES ('E', 'PLN', 'Zloty', 'Zloty');
INSERT INTO public.rapt_currencyt VALUES ('E', 'PYG', 'Guarani', 'Guarani');
INSERT INTO public.rapt_currencyt VALUES ('E', 'QAR', 'Qatari Rial', 'Qatari Rial');
INSERT INTO public.rapt_currencyt VALUES ('E', 'RON', 'Romanian Leu', 'Romanian Leu');
INSERT INTO public.rapt_currencyt VALUES ('E', 'RSD', 'Serbian Dinar', 'Serbian Dinar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'RUB', 'Russian Ruble', 'Russian Ruble');
INSERT INTO public.rapt_currencyt VALUES ('E', 'RWF', 'Rwanda Franc', 'Rwanda Franc');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SAR', 'Saudi Riyal', 'Saudi Riyal');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SBD', 'Solomon Islands', 'Solomon Islands Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SCR', 'Seychelles Rupe', 'Seychelles Rupee');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SDG', 'Sudanese Pound', 'Sudanese Pound');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SEK', 'Swedish Krona', 'Swedish Krona');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SGD', 'Singapore Dolla', 'Singapore Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SHP', 'Saint Helena Po', 'Saint Helena Pound');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SLE', 'Leone', 'Leone');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SOS', 'Somali Shilling', 'Somali Shilling');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SRD', 'Surinam Dollar', 'Surinam Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SSP', 'South Sudanese ', 'South Sudanese Pound');
INSERT INTO public.rapt_currencyt VALUES ('E', 'STN', 'Dobra', 'Dobra');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SVC', 'El Salvador Col', 'El Salvador Colon');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SYP', 'Syrian Pound', 'Syrian Pound');
INSERT INTO public.rapt_currencyt VALUES ('E', 'SZL', 'Lilangeni', 'Lilangeni');
INSERT INTO public.rapt_currencyt VALUES ('E', 'THB', 'Baht', 'Baht');
INSERT INTO public.rapt_currencyt VALUES ('E', 'TJS', 'Somoni', 'Somoni');
INSERT INTO public.rapt_currencyt VALUES ('E', 'TMT', 'Turkmenistan Ne', 'Turkmenistan New Manat');
INSERT INTO public.rapt_currencyt VALUES ('E', 'TND', 'Tunisian Dinar', 'Tunisian Dinar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'TOP', 'Pa''anga', 'Pa''anga');
INSERT INTO public.rapt_currencyt VALUES ('E', 'TRY', 'Turkish Lira', 'Turkish Lira');
INSERT INTO public.rapt_currencyt VALUES ('E', 'TTD', 'Trinidad and To', 'Trinidad and Tobago Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'TWD', 'New Taiwan Doll', 'New Taiwan Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'TZS', 'Tanzanian Shill', 'Tanzanian Shilling');
INSERT INTO public.rapt_currencyt VALUES ('E', 'UAH', 'Hryvnia', 'Hryvnia');
INSERT INTO public.rapt_currencyt VALUES ('E', 'UGX', 'Uganda Shilling', 'Uganda Shilling');
INSERT INTO public.rapt_currencyt VALUES ('E', 'USD', 'US Dollar', 'US Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'UYU', 'Peso Uruguayo', 'Peso Uruguayo');
INSERT INTO public.rapt_currencyt VALUES ('E', 'UZS', 'Uzbekistan Sum', 'Uzbekistan Sum');
INSERT INTO public.rapt_currencyt VALUES ('E', 'VES', 'Bolivar Soberan', 'Bolivar Soberano');
INSERT INTO public.rapt_currencyt VALUES ('E', 'VND', 'Dong', 'Dong');
INSERT INTO public.rapt_currencyt VALUES ('E', 'VUV', 'Vatu', 'Vatu');
INSERT INTO public.rapt_currencyt VALUES ('E', 'WST', 'Tala', 'Tala');
INSERT INTO public.rapt_currencyt VALUES ('E', 'XAF', 'CFA Franc BEAC', 'CFA Franc BEAC');
INSERT INTO public.rapt_currencyt VALUES ('E', 'XCD', 'East Caribbean ', 'East Caribbean Dollar');
INSERT INTO public.rapt_currencyt VALUES ('E', 'XOF', 'CFA Franc BCEAO', 'CFA Franc BCEAO');
INSERT INTO public.rapt_currencyt VALUES ('E', 'XPF', 'CFP Franc', 'CFP Franc');
INSERT INTO public.rapt_currencyt VALUES ('E', 'YER', 'Yemeni Rial', 'Yemeni Rial');
INSERT INTO public.rapt_currencyt VALUES ('E', 'ZAR', 'Rand', 'Rand');
INSERT INTO public.rapt_currencyt VALUES ('E', 'ZMW', 'Zambian Kwacha', 'Zambian Kwacha');
INSERT INTO public.rapt_currencyt VALUES ('E', 'ZWG', 'Zimbabwe Gold', 'Zimbabwe Gold');

INSERT INTO public.rapt_draft_admin VALUES ('cdeffc1e-5fbf-4562-8378-21f728a4ef87', '2026-12-22 10:20:02.823474+00', 'CB9980000001', '2026-12-22 10:20:02.839162+00', 'CB9980000001', 'CB9980000001', 'ZRT_R_Travel', '2026-12-22 10:20:02.786+00');

INSERT INTO public.rapt_event VALUES ('45947f2d-87fe-47d6-948f-14c94fe1d8b2', 'ZRT_R_TRAVEL', 'Travel', 'TravelCreated', '{"TravelUUID": "77a1390f-8545-4d20-9c74-86bdb85ec4d5"}', '{}', 'PROCESSED', 'STORED', '', 'CB9980000001', '2026-12-22 10:20:02.63269+00', '2026-12-22 10:20:02.686674+00');
INSERT INTO public.rapt_event VALUES ('17d3cf64-b56d-4099-bf18-0471b8133fe0', 'ZRT_R_TRAVEL', 'Travel', 'DescriptionChanged', '{"TravelUUID": "77a1390f-8545-4d20-9c74-86bdb85ec4d5"}', '{"DiscountPercent": 10}', 'ERROR', '', 'ZCL_RT_TRAVEL_EVENTS=>LCL_TRAVEL_EVENTS->on_changed: BEHAVIOR_ILLEGAL_STATEMENT: RAISE ENTITY EVENT TRAVEL~TRAVELCREATED is allowed in the late save phase only (save_modified of the saver class)', 'CB9980000001', '2026-12-22 10:20:02.664106+00', '2026-12-22 10:20:02.701153+00');
INSERT INTO public.rapt_event VALUES ('665ea5f1-ac3a-4486-8ba5-11c30dc3b6d0', 'ZRT_R_TRAVEL', 'Travel', 'TravelCreated', '{"TravelUUID": "847d9e33-6dd9-4705-81fa-87cac5cf7196"}', '{}', 'PROCESSED', 'STORED', '', 'CB9980000001', '2026-12-22 10:20:02.724148+00', '2026-12-22 10:20:02.748559+00');
INSERT INTO public.rapt_event VALUES ('17e60287-a2a1-4f7f-afd6-30c6300c8f38', 'ZRT_R_TRAVEL', 'Travel', 'DescriptionChanged', '{"TravelUUID": "847d9e33-6dd9-4705-81fa-87cac5cf7196"}', '{"DiscountPercent": 10}', 'ERROR', '', 'ZCL_RT_TRAVEL_EVENTS=>LCL_TRAVEL_EVENTS->on_changed: BEHAVIOR_ILLEGAL_STATEMENT: RAISE ENTITY EVENT TRAVEL~TRAVELCREATED is allowed in the late save phase only (save_modified of the saver class)', 'CB9980000001', '2026-12-22 10:20:02.738175+00', '2026-12-22 10:20:02.758041+00');
INSERT INTO public.rapt_event VALUES ('ea327f53-dd91-48b4-90a5-635482e31fe9', 'ZRT_R_TRAVEL', 'Travel', 'DescriptionChanged', '{"TravelUUID": "77a1390f-8545-4d20-9c74-86bdb85ec4d5"}', '{"DiscountPercent": 10}', 'ERROR', '', 'ZCL_RT_TRAVEL_EVENTS=>LCL_TRAVEL_EVENTS->on_changed: BEHAVIOR_ILLEGAL_STATEMENT: RAISE ENTITY EVENT TRAVEL~TRAVELCREATED is allowed in the late save phase only (save_modified of the saver class)', 'CB9980000001', '2026-12-22 10:20:02.783306+00', '2026-12-22 10:20:02.797146+00');

INSERT INTO public.rapt_identity_client VALUES ('dyn-eoXdrVTfkocbQfHpm_0Elg', 'Snapshot client', '["https://client.example.com/callback"]', '2026-12-22 10:20:02.858516+00', NULL);

INSERT INTO public.rapt_identity_user VALUES ('admin', 'scrypt$16384$8$1$GlebNGRg-9SrHfPXPSjkhg$7jQXSGrYOaeUwW_lHYfhh3GJ3jrg8sco3rhUPWTvbIU', 'Administrator', NULL, '["rapt_admin"]', '{}', NULL, false, true, 0, NULL, NULL, '2026-12-22 10:20:01.923825+00', '2026-12-22 10:20:01.923825+00');

INSERT INTO public.rapt_ui_variant VALUES ('first.user@example.com', 'Travel', '{"items":[{"key":"mine","title":"My view","favorite":true,"content":{}}]}', '2026-12-22 10:20:02.855027+00');

INSERT INTO public.zrt_booking VALUES ('8270f181-a3fa-43de-b027-ecb0277ce372', '77a1390f-8545-4d20-9c74-86bdb85ec4d5', '0001', '2026-06-01', 'LH', '0400', '2026-07-02', 150.00, 'EUR', '', '2026-12-22 10:20:02.639+00');
INSERT INTO public.zrt_booking VALUES ('3811c8dc-3c42-4fec-8544-d31cb9bd0f68', '847d9e33-6dd9-4705-81fa-87cac5cf7196', '0001', '2026-06-01', 'LH', '0400', '2026-07-02', 150.00, 'EUR', '', '2026-12-22 10:20:02.728+00');

INSERT INTO public.zrt_d_booking VALUES ('8270f181-a3fa-43de-b027-ecb0277ce372', '77a1390f-8545-4d20-9c74-86bdb85ec4d5', '0001', '2026-06-01', 'LH', '0400', '2026-07-02', 150.00, 'EUR', '', '2026-12-22 10:20:02.823474+00', 'cdeffc1e-5fbf-4562-8378-21f728a4ef87', true, '2026-12-22 10:20:02.823474+00', '2026-12-22 10:20:02.823474+00');

INSERT INTO public.zrt_d_travel VALUES ('77a1390f-8545-4d20-9c74-86bdb85ec4d5', '00000001', '070001', '000100', '2026-07-01', '2026-07-15', 20.50, 170.50, 'EUR', 'Draft of 0.12.0', 'O', 'CB9980000001', '2026-12-22 10:20:02.636+00', 'CB9980000001', '2026-12-22 10:20:02.786+00', '2026-12-22 10:20:02.839162+00', 'cdeffc1e-5fbf-4562-8378-21f728a4ef87', true, '2026-12-22 10:20:02.823474+00', '2026-12-22 10:20:02.839162+00');

INSERT INTO public.zrt_travel VALUES ('77a1390f-8545-4d20-9c74-86bdb85ec4d5', '00000001', '070001', '000100', '2026-07-01', '2026-07-15', 20.50, 170.50, 'EUR', 'Saved by 0.12.0', 'O', 'CB9980000001', '2026-12-22 10:20:02.636+00', 'CB9980000001', '2026-12-22 10:20:02.786+00', '2026-12-22 10:20:02.786+00');
INSERT INTO public.zrt_travel VALUES ('847d9e33-6dd9-4705-81fa-87cac5cf7196', '00000002', '070001', '000100', '2026-07-01', '2026-07-15', 20.50, 170.50, 'EUR', 'Consumed by CB9980000001', 'A', 'CB9980000001', '2026-12-22 10:20:02.726+00', 'CB9980000001', '2026-12-22 10:20:02.805+00', '2026-12-22 10:20:02.805+00');

SELECT pg_catalog.setval('public.rapt_abap_user_seq', 9980000001, true);

SELECT pg_catalog.setval('public.rapt_change_number_seq', 6, true);

ALTER TABLE ONLY public.rapt_abap_user
    ADD CONSTRAINT rapt_abap_user_abap_name_key UNIQUE (abap_name);

ALTER TABLE ONLY public.rapt_abap_user
    ADD CONSTRAINT rapt_abap_user_pkey PRIMARY KEY (idp_id);

ALTER TABLE ONLY public.rapt_application_job
    ADD CONSTRAINT rapt_application_job_pkey PRIMARY KEY (job_name, job_count);

ALTER TABLE ONLY public.rapt_change_document_item
    ADD CONSTRAINT rapt_change_document_item_pkey PRIMARY KEY (objectclas, objectid, changenr, item_number);

ALTER TABLE ONLY public.rapt_change_document
    ADD CONSTRAINT rapt_change_document_pkey PRIMARY KEY (objectclas, objectid, changenr);

ALTER TABLE ONLY public.rapt_currency
    ADD CONSTRAINT rapt_currency_pkey PRIMARY KEY (waers);

ALTER TABLE ONLY public.rapt_currencyt
    ADD CONSTRAINT rapt_currencyt_pkey PRIMARY KEY (spras, waers);

ALTER TABLE ONLY public.rapt_draft_admin
    ADD CONSTRAINT rapt_draft_admin_pkey PRIMARY KEY ("DraftUUID");

ALTER TABLE ONLY public.rapt_draft_user
    ADD CONSTRAINT rapt_draft_user_pkey PRIMARY KEY ("DraftUUID", "UserID");

ALTER TABLE ONLY public.rapt_event
    ADD CONSTRAINT rapt_event_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY public.rapt_identity_client
    ADD CONSTRAINT rapt_identity_client_pkey PRIMARY KEY (client_id);

ALTER TABLE ONLY public.rapt_identity_key
    ADD CONSTRAINT rapt_identity_key_pkey PRIMARY KEY (kid);

ALTER TABLE ONLY public.rapt_identity_refresh
    ADD CONSTRAINT rapt_identity_refresh_pkey PRIMARY KEY (token_sha256);

ALTER TABLE ONLY public.rapt_identity_user
    ADD CONSTRAINT rapt_identity_user_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.rapt_ui_variant
    ADD CONSTRAINT rapt_ui_variant_pkey PRIMARY KEY (user_id, page);

ALTER TABLE ONLY public.zrt_booking
    ADD CONSTRAINT zrt_booking_pkey PRIMARY KEY (booking_uuid);

ALTER TABLE ONLY public.zrt_d_booking
    ADD CONSTRAINT zrt_d_booking_pkey PRIMARY KEY ("BookingUUID");

ALTER TABLE ONLY public.zrt_d_travel
    ADD CONSTRAINT zrt_d_travel_pkey PRIMARY KEY ("TravelUUID");

ALTER TABLE ONLY public.zrt_travel
    ADD CONSTRAINT zrt_travel_pkey PRIMARY KEY (travel_uuid);

CREATE INDEX rapt_change_document_date_idx ON public.rapt_change_document USING btree (objectclas, udate, utime);

CREATE INDEX rapt_draft_message_idx ON public.rapt_draft_message USING btree ("DraftUUID", "Entity", "Instance");

CREATE INDEX zrt_booking_travel_fk_idx ON public.zrt_booking USING btree (parent_uuid);

CREATE INDEX zrt_d_booking_draft_idx ON public.zrt_d_booking USING btree ("DraftUUID");

CREATE INDEX zrt_d_travel_draft_idx ON public.zrt_d_travel USING btree ("DraftUUID");

ALTER TABLE ONLY public.rapt_change_document_item
    ADD CONSTRAINT rapt_change_document_item_objectclas_objectid_changenr_fkey FOREIGN KEY (objectclas, objectid, changenr) REFERENCES public.rapt_change_document(objectclas, objectid, changenr) ON DELETE CASCADE;

ALTER TABLE ONLY public.zrt_booking
    ADD CONSTRAINT zrt_booking_travel_fk FOREIGN KEY (parent_uuid) REFERENCES public.zrt_travel(travel_uuid) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;
