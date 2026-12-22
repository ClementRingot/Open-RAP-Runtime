# From zero to production

This tutorial takes one application from an empty folder to a server with real users and their
data, then to an SAP system. It uses the sales management application of `rapt new --template
management` ([D148](DECISIONS.md)), but every step is the same for your own business objects.
The CI follows steps 1 to 7 on a clean machine at each change ([D198](DECISIONS.md)).
The [guide](GUIDE.md) is the reference for each command; [DEPLOYMENT.md](DEPLOYMENT.md) details
the servers.

| Step | Command | Result |
|---|---|---|
| 1. Install | `npm install -g @open-rap/cli` | the `rapt` command |
| 2. Create | `rapt new sales --template management` | the RAP sources, in abapGit format |
| 3. Develop | `rapt dev sales` | the application at `http://localhost:8080/`, rebuilt on each save |
| 4. Check | `rapt check sales`, `rapt abapgit sales --check` | the sources still activate on SAP |
| 5. Build | `rapt build sales --out out/sales` | a standalone Node.js application |
| 6. Run | `docker compose --env-file identity.env up --build` | a server with sign-in |
| 7. Operate | `npm run import`, `npm run backup`, a new build | data, backups, new versions |
| 8. SAP | abapGit | the same sources in an SAP BAIP, ABAP Environment |

## 1. Install

Either the VS Code extension `open-rap-runtime-vscode.vsix` (it contains `rapt`, OpenUI5 and
PGlite), or Node.js 22 or later and:

```sh
npm install -g @open-rap/cli
```

Nothing else: no SAP system, no database server, no Docker for development.

## 2. Create the application

In an empty folder, the workspace:

```sh
rapt new sales --template management
```

In VS Code: *RAP: New sales management application (template)…*. The command writes
`sales/`, a project in abapGit format, and `launchpad.json`, the launchpad of the workspace with
the tile of the application:

```
launchpad.json                  the launchpad of the workspace (rapt launchpad, §9 of the guide)
sales/
  .abapgit.xml, src/            the RAP objects: tables, CDS views, behaviors, behavior pools,
                                message class, service definitions and binding, draft tables
  rapt/config.json              mode standard, the Overview Page
  rapt/number-ranges.json       the intervals of the number range objects ZMG_CUST, ZMG_PROD, ZMG_ORDER
  rapt/seed.json                three customers, three products, two orders
  forms/ZMG_SALES_ORDER/        the print form: its data service and its layout
  README.md, AGENTS.md          what the application holds; the rules for an AI agent
```

`--prefix ZSD` names the objects `ZSD_…` instead of `ZMG_…` (Z or Y and at most 3 more
characters). The project is in `standard` mode: its sources are ABAP Cloud as written in ADT, and
Open RAP Runtime runs them as SAP does ([§4 of the guide](GUIDE.md)).

## 3. Develop

```sh
rapt dev sales
```

`http://localhost:8080/` is the development launchpad: the tile of the application, the
documentation, the `$metadata`. The application opens on its Overview Page (revenue, new orders,
latest orders, customers, products); from there, or from the lists:

- create a customer: its number comes from the number range object `ZMG_CUST` when it is saved;
- create a sales order: it is a draft until *Save*; the defaults are set (status *New*, today,
  EUR); add items, each with its product: the item number, the price, the unit and the amount
  are set, and the total of the order follows;
- *Save* runs the validations (an unknown customer or product, a quantity of zero) and gives the
  order its number;
- *Confirm* and *Cancel Order* change the status, enabled by the instance feature control;
- *Export* writes a list to a spreadsheet;
- *Print* renders the form into a PDF kept in the order. In `standard` mode the layout is an XDP
  rendered by the SAP Forms Service by Adobe: without `DESTINATION_ADS_URL` the action answers
  that the Adobe Document Services are not configured. Created with `--mode enhanced`, the
  project has an HTML layout the application renders itself.

The development server has no sign-in (user `DEVELOPER`, every authorization; `DEV_ROLES`
simulates a role). Its data is kept between builds.

**A change.** Add a VAT number to the customers: the field in the table, the element in the view
and its projection, the mapping of the behavior, the annotation of the Object Page.

```
src/zmg_customer.tabl.astabl       vat_number            : abap.char(20);
src/zmg_r_customer.ddls.asddls     @EndUserText.label: 'VAT Number'
                                   vat_number            as VATNumber,
src/zmg_c_customer.ddls.asddls     VATNumber,
src/zmg_r_customer.bdef.asbdef     VATNumber          = vat_number;      (mapping for zmg_customer)
src/zmg_c_customer.ddlx.asddlxs    @UI.identification: [ { position: 50 } ]
                                   VATNumber;
```

On save, `rapt dev` rebuilds the application and adds the column to the table of the
development database: the customers already there keep their data. An error is shown in the
terminal and in the Problems panel of VS Code as `file:line:column`, and the previous build keeps
running.

## 4. Check

```sh
rapt check sales --warnings-as-errors     # the diagnostics; exit code 1 on an error (or a warning)
rapt abapgit sales                        # the abapGit XML of the changed table (src/zmg_customer.tabl.xml)
rapt abapgit sales --check                # exit code 1 when an XML file is missing or outdated
```

A table is written as source (`.tabl.astabl`); abapGit imports its XML, which `rapt abapgit`
derives. In a CI, `npx @open-rap/cli check sales --warnings-as-errors` and `npx @open-rap/cli
abapgit sales --check` keep the repository importable into SAP.

## 5. Build

```sh
rapt build sales --out out/sales
```

`out/sales` is a standalone Node.js application: its model, the PostgreSQL schema, the
`$metadata`, the transpiled behavior pools, the OpenUI5 UI, and `package.json`, `server.mjs`,
`Dockerfile`, `docker-compose.yml`, `identity.env`, `manifest.yml` (Cloud Foundry),
`.env.example` (every variable) and a `README.md`. To ship the launchpad of the workspace with all
its applications instead: `rapt launchpad launchpad.json --out out/launchpad`
([DEPLOYMENT.md](DEPLOYMENT.md)).

Try it on your machine, with an embedded database:

```sh
cd out/sales
npm install
PGLITE_DIR=./data SEED=auto npm start      # http://localhost:8080/
```

`SEED=auto` loads `rapt/seed.json` into empty tables: for a demonstration, not for production.

## 6. Run it on a server

A server needs a PostgreSQL database and the sign-in of the users. Without an identity provider
(Keycloak, SAP Cloud Identity Services, Microsoft Entra ID), the application is its own
([D142](DECISIONS.md)). In `out/sales`, edit `identity.env`: `IDENTITY_ADMIN_PASSWORD`, a long
random `SESSION_SECRET` (`openssl rand -hex 32`) and, on a server, the address the users see
(`OIDC_ISSUER=https://sales.example.com/identity`, and `PUBLIC_URL` in `docker-compose.yml`).
Then:

```sh
docker compose --env-file identity.env up --build -d
```

The application starts with a PostgreSQL database and creates the user `admin`; the first sign-in
asks for a new password. *Maintain Business Users* (`/ui/users/index.html`) creates the other
users with a temporary password, locks them and resets their passwords.

Before real users:

- **authorizations**: the template allows every signed-in user everything
  (`get_global_authorizations` answers *allowed*, the views have no access control). Write the
  roles in `rapt/authorizations.json` and check them with `AUTHORITY-CHECK` in the behavior pools,
  as on SAP ([§5 of the guide](GUIDE.md), [D34](DECISIONS.md)); give the roles to the users in
  *Maintain Business Users*;
- **HTTPS**: the application speaks HTTP; put a reverse proxy, an ingress or the router of the
  platform in front of it ([DEPLOYMENT.md](DEPLOYMENT.md));
- **printing**: in `standard` mode, `DESTINATION_ADS_URL` and its OAuth 2.0 client
  (`DESTINATION_ADS_TOKEN_URL`, `DESTINATION_ADS_CLIENT_ID`, `DESTINATION_ADS_CLIENT_SECRET`) name
  the SAP Forms Service by Adobe ([D145](DECISIONS.md));
- **an identity provider of the company**: `AUTH_MODE=oidc` with `OIDC_ISSUER`,
  `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` instead of `IDENTITY=on`; SAP BAIP Cloud Foundry:
  [DEPLOYMENT.md](DEPLOYMENT.md).

## 7. Operate

**Your data.** The rows of a CSV, Excel or JSON file go through the behavior of the business
object, as if a user typed them: numbering, determinations, validations
([D144](DECISIONS.md)). A refused row is reported with its line and the message of the BO; the
others are saved.

```sh
npm run import -- Customer customers.csv
# customers.csv:3: Enter the name of the customer
# import into Customer: 1 created, 1 failed (2 rows)
```

The headers are the names of the properties or their labels: the *Export* of a list gives the
format. With Docker, `docker compose exec app node server.mjs import …` ([DEPLOYMENT.md](DEPLOYMENT.md)).

**Backups** ([D141](DECISIONS.md)):

```sh
npm run backup -- backup.jsonl.gz
# backup written to backup.jsonl.gz: 23 tables, 768 rows
docker compose exec -T app node server.mjs backup - > backup.jsonl.gz
```

`restore` puts a backup back, the application stopped; a backup of an earlier version is
restored into the tables of the current one.

**A new version** ([D140](DECISIONS.md)). Change the sources, check them (step 4), build again
into the same folder and restart: at start-up the application adjusts the tables that exist, as
the activation of a changed table does on SAP.

```
schema: zmg_customer.vat_number: new column character varying(20)
Service ready at http://127.0.0.1:8080
```

A change that may lose data (a removed field, a shorter type) stops the start with the list of
the changes: back up, then start once with `SCHEMA=convert`.

## 8. To SAP

The project is an abapGit repository of ABAP Cloud sources: push it to a Git server, then in the
ABAP Development Tools of an SAP BAIP, ABAP Environment, link it with *abapGit Repositories*, pull
and activate. Then, as the `README.md` of the project lists:

- create the number range objects `ZMG_CUST`, `ZMG_PROD` and `ZMG_ORDER` and their interval `01`
  (*Manage Number Range Intervals*): `rapt/number-ranges.json` stands for them in Open RAP
  Runtime, which SAP does not import;
- upload the form template (*Maintain Form Templates*) with its data service
  `ZMG_FP_SALESORDER`: `forms/` stands for it;
- publish the service binding `ZMG_UI_SALES_O4` and create the SAP Fiori elements application.

The application of the template has not yet been activated on SAP BAIP
([KNOWN_GAPS.md](../KNOWN_GAPS.md)). On a shared system such as the SAP BAIP trial, `rapt abapgit
sales --suffix XYZ --out <dir>` writes a copy whose objects all end with `XYZ`
([§7 of the guide](GUIDE.md)).

The same sources then run in both places: Open RAP Runtime for a site, a customer or a test
without an SAP system, SAP for the rest; [FEATURES.md](FEATURES.md) and
[KNOWN_GAPS.md](../KNOWN_GAPS.md) say where they differ.
